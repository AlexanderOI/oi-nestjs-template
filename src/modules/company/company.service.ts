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
import type { EnvironmentVariables } from '#/platform/config/env.validation';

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
    private readonly companies: CompanyRepository,
    private readonly roles: RoleRepository,
    private readonly users: UserRepository,
    private readonly invitations: InvitationService,
    private readonly config: ConfigService<EnvironmentVariables, true>,
  ) {}

  /** Sign-up's personal company, in the sign-up transaction. */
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
  async create(caller: AuthUser, { name, slug, adminEmail }: CreateCompanyDto) {
    if (adminEmail !== undefined && !caller.isPlatformAdmin) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message:
          'Only the platform admin can create a company for someone else',
        code: 'platform_admin_required',
      });
    }
    const { company, invitation } = await this.db.transaction(async (tx) => {
      if (!caller.isPlatformAdmin) {
        await this.users.lockForUpdate(caller.id, tx);
        const created = await this.companies.countCreatedBy(caller.id, tx);
        if (created >= this.config.get('MAX_COMPANIES_PER_USER', { infer: true })) {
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
        caller.id,
        tx,
      );
      let invitation: CreatedInvitation | null = null;
      if (adminEmail === undefined) {
        await this.makeAdmin(company.id, caller.id, tx);
      } else {
        const adminRole = await this.roles.createSystemAdmin(company.id, tx);
        invitation = await this.invitations.create(
          {
            companyId: company.id,
            companyName: company.name,
            email: adminEmail,
            invitedBy: caller.id,
            roleIds: [adminRole],
          },
          tx,
        );
      }
      return { company, invitation };
    });
    if (invitation) {
      // The company exists either way; a failed email is logged, as at sign-up.
      await this.invitations.send(invitation).catch((error: unknown) => {
        this.logger.error('Could not queue the invitation email', error);
      });
    }
    return company;
  }

  async update(id: string, changes: UpdateCompanyDto) {
    const company = await this.companies
      .update(id, changes)
      .catch((error: unknown) => {
        if (error instanceof SlugTakenError) throw slugTaken();
        throw error;
      });
    if (!company) throw notFound();
    return company;
  }

  page(limit: number, after?: string) {
    return this.companies.page(limit, after);
  }

  async findOne(id: string) {
    const company = await this.companies.findById(id);
    if (!company) throw notFound();
    return company;
  }

  async setActive(id: string, active: boolean) {
    const company = await this.companies.setActive(id, active);
    if (!company) throw notFound();
    return company;
  }

  mine(userId: string) {
    return this.roles.memberCompanies(userId);
  }

  private async makeAdmin(companyId: string, userId: string, tx: Transaction) {
    const adminRole = await this.roles.createSystemAdmin(companyId, tx);
    await this.companies.addMembership(
      { companyId, userId, status: 'active' },
      tx,
    );
    await this.roles.grant(companyId, userId, [adminRole], tx);
  }

  // An explicit slug that is taken is a 409; a derived one gets the next
  // free suffix, retried when a concurrent insert takes it first.
  private async insert(
    target: { name: string; slug: string } | { name: string; base: string },
    createdBy: string,
    tx: Transaction,
  ): Promise<Company> {
    if ('slug' in target) {
      const company = await this.companies.insertIfSlugFree(
        { name: target.name, slug: target.slug, createdBy },
        tx,
      );
      if (!company) throw slugTaken();
      return company;
    }
    for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt++) {
      const slug = nextFreeSlug(
        target.base,
        await this.companies.slugsLike(target.base, tx),
      );
      const company = await this.companies.insertIfSlugFree(
        { name: target.name, slug, createdBy },
        tx,
      );
      if (company) return company;
    }
    throw new Error(`Could not find a free slug for "${target.base}"`);
  }
}
