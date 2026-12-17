import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database, Transaction } from '#/database';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { SlugTakenError } from '#/modules/company/company.errors';
import {
  type Company,
  CompanyRepository,
} from '#/modules/company/company.repository';
import type { CreateCompanyDto } from '#/modules/company/dto/create-company.dto';
import type { UpdateCompanyDto } from '#/modules/company/dto/update-company.dto';
import {
  type CreatedInvitation,
  InvitationService,
} from '#/modules/invitation/invitation.service';
import { nextFreeSlug, slugify } from '#/modules/company/utils/slug';
import { RoleRepository } from '#/modules/role/role.repository';
import { UserRepository } from '#/modules/user/user.repository';
import type {
  CompanySort,
  ListCompaniesQueryDto,
} from '#/modules/company/dto/list-companies-query.dto';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { mapInvalidCursor, pageWindow } from '#/platform/pagination/pagination';

const SLUG_ATTEMPTS = 5;

const slugTaken = () =>
  new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message: 'This slug is already taken',
    code: 'slug_taken',
  });

const notFound = () => new NotFoundException('Company not found');

@Injectable()
export class CompanyService {
  private readonly logger = new Logger(CompanyService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly companyRepository: CompanyRepository,
    private readonly roleRepository: RoleRepository,
    private readonly userRepository: UserRepository,
    private readonly invitationService: InvitationService,
    private readonly configService: ConfigService<EnvironmentVariables, true>,
  ) {}

  async createPersonal(user: { id: string; username: string }, tx: Transaction) {
    const company = await this.insert(
      { name: user.username, base: slugify(user.username) },
      user.id,
      tx,
    );

    await this.makeAdmin(company.id, user.id, tx);

    return company;
  }

  // The count runs after locking the creator's row, so concurrent creates by
  // one user queue behind each other and each sees the ones committed before.
  async create(authUser: AuthUser, { name, slug, adminEmail }: CreateCompanyDto) {
    if (adminEmail !== undefined && !authUser.isPlatformAdmin) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message:
          'Only the platform admin can create a company for someone else',
        code: 'platform_admin_required',
      });
    }

    const { company, invitation } = await this.db.transaction(async (tx) => {
      if (!authUser.isPlatformAdmin) {
        await this.userRepository.lockForUpdate(authUser.id, tx);
        const created = await this.companyRepository.countCreatedBy(authUser.id, tx);

        if (created >= this.configService.get('MAX_COMPANIES_PER_USER', { infer: true })) {
          throw new ForbiddenException({
            statusCode: 403,
            error: 'Forbidden',
            message: 'You have reached the limit of companies you can create',
            code: 'company_limit_reached',
          });
        }
      }

      const company = await this.insert(
        slug ? { name, slug } : { name, base: slugify(name) },
        authUser.id,
        tx,
      );

      let invitation: CreatedInvitation | null = null;

      if (adminEmail === undefined) {
        await this.makeAdmin(company.id, authUser.id, tx);
      } else {
        const adminRole = await this.roleRepository.createSystemAdmin(company.id, tx);
        invitation = await this.invitationService.create(
          {
            companyId: company.id,
            companyName: company.name,
            email: adminEmail,
            invitedBy: authUser.id,
            roleIds: [adminRole],
          },
          tx,
        );
      }

      return { company, invitation };
    });

    if (invitation) {
      await this.invitationService.send(invitation).catch((error: unknown) => {
        this.logger.error('Could not queue the invitation email', error);
      });
    }

    return company;
  }

  async update(id: string, changes: UpdateCompanyDto) {
    const company = await this.companyRepository
      .update(id, changes)
      .catch((error: unknown) => {
        if (error instanceof SlugTakenError) throw slugTaken();
        throw error;
      });

    if (!company) throw notFound();

    return company;
  }

  page(query: ListCompaniesQueryDto) {
    return this.companyRepository
      .page(pageWindow<CompanySort>(query))
      .catch(mapInvalidCursor);
  }

  async findOne(id: string) {
    const company = await this.companyRepository.findById(id);
    if (!company) throw notFound();

    return company;
  }

  async setActive(id: string, active: boolean) {
    const company = await this.companyRepository.setActive(id, active);
    if (!company) throw notFound();

    return company;
  }

  mine(userId: string) {
    return this.roleRepository.memberCompanies(userId);
  }

  private async makeAdmin(companyId: string, userId: string, tx: Transaction) {
    const adminRole = await this.roleRepository.createSystemAdmin(companyId, tx);
    await this.companyRepository.addMembership(
      { companyId, userId, status: 'active' },
      tx,
    );

    await this.roleRepository.grant(companyId, userId, [adminRole], tx);
  }

  // An explicit slug that is taken is a 409; a derived one gets the next
  // free suffix, retried when a concurrent insert takes it first.
  private async insert(
    target: { name: string; slug: string } | { name: string; base: string },
    createdBy: string,
    tx: Transaction,
  ): Promise<Company> {
    if ('slug' in target) {
      const company = await this.companyRepository.insertIfSlugFree(
        { name: target.name, slug: target.slug, createdBy },
        tx,
      );

      if (!company) throw slugTaken();

      return company;
    }

    for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt++) {
      const slug = nextFreeSlug(
        target.base,
        await this.companyRepository.slugsLike(target.base, tx),
      );

      const company = await this.companyRepository.insertIfSlugFree(
        { name: target.name, slug, createdBy },
        tx,
      );

      if (company) return company;
    }

    throw new Error(`Could not find a free slug for "${target.base}"`);
  }
}
