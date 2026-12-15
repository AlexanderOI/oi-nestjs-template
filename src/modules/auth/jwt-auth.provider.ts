import {
  BadRequestException,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { isUUID } from 'class-validator';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { COMPANY_HEADER } from '#/modules/authorization/company-header';
import {
  ALL_COMPANY_PERMISSIONS,
  ALL_PLATFORM_PERMISSIONS,
} from '#/modules/authorization/permissions';
import { RoleRepository } from '#/modules/role/role.repository';
import { UserRepository } from '#/modules/user/user.repository';

const NOT_A_MEMBER = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'You are not a member of this company',
  code: 'not_a_member',
};

@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly roleRepository: RoleRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  override async authenticate(context: ExecutionContext) {
    const result = await super.authenticate(context);
    const companyId = this.header(context, COMPANY_HEADER);

    if (!result || companyId === undefined) return result;

    return { ...result, user: await this.inCompany(result.user, companyId) };
  }

  async validate({ sub, ver }: JwtClaims): Promise<AuthUser | null> {
    if (!sub) return null;

    const found = await this.userRepository.findTokenOwner(sub);
    if (!found || (ver ?? 0) !== found.tokenVersion) return null;

    return {
      ...found.user,
      isPlatformAdmin: found.isPlatformAdmin,
      platformPermissions: found.isPlatformAdmin
        ? ALL_PLATFORM_PERMISSIONS
        : [],
      companyId: null,
      roles: [],
      permissions: [],
    };
  }

  private async inCompany(user: AuthUser, header: string) {
    if (!isUUID(header)) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: `${COMPANY_HEADER} must be a UUID`,
        code: 'invalid_company_id',
      });
    }

    const companyId = header.toLowerCase();
    const access = await this.roleRepository.companyAccess(user.id, companyId);
    const member = access?.membershipStatus === 'active';

    if (!access || (!member && !user.isPlatformAdmin)) {
      throw new ForbiddenException(NOT_A_MEMBER);
    }

    if (!access.companyActive) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'This company is deactivated',
        code: 'company_inactive',
      });
    }

    return {
      ...user,
      companyId,
      roles: member ? access.roles : [],
      permissions: user.isPlatformAdmin
        ? ALL_COMPANY_PERMISSIONS
        : access.permissions,
    };
  }
}
