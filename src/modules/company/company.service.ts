import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import type { Database, Transaction } from '#/database';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { companyRequired } from '#/modules/authorization/company-header';
import {
  MembershipsChangedError,
  SlugTakenError,
} from '#/modules/company/company.errors';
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
import { companyInPath } from '#/modules/company/utils/company-in-path';
import { nextFreeSlug, slugify } from '#/modules/company/utils/slug';
import { RoleRepository } from '#/modules/role/role.repository';
import { UserRepository } from '#/modules/user/user.repository';
import type {
  CompanySort,
  ListCompaniesQueryDto,
} from '#/modules/company/dto/list-companies-query.dto';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { mapInvalidCursor, pageWindow } from '#/platform/pagination/pagination';
import { discardOnError } from '#/platform/storage/discard-on-error';
import { PUBLIC_DISK } from '#/platform/storage/storage.config';

const SLUG_ATTEMPTS = 5;

const slugTaken = () =>
  new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message: 'This slug is already taken',
    code: 'slug_taken',
  });

const notFound = () => new NotFoundException('Company not found');

const notAMember = () =>
  new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    message: 'You are not a member of this company',
    code: 'not_a_member',
  });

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
    @InjectDisk(PUBLIC_DISK) private readonly publicFiles: StorageDisk,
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

    return this.withLogoUrl(company);
  }

  async update(authUser: AuthUser, id: string, changes: UpdateCompanyDto) {
    const companyId = await companyInPath(authUser, id);
    const company = await this.companyRepository
      .update(companyId, changes)
      .catch((error: unknown) => {
        if (error instanceof SlugTakenError) throw slugTaken();
        throw error;
      });

    if (!company) throw notFound();

    return this.withLogoUrl(company);
  }

  // Deletes the caller's membership and, with it, its roles. Locks company,
  // membership, then roles, the order of every change that can remove an
  // Admin. The account and its tokens are untouched: access ends because every
  // request with X-Company-Id checks the membership.
  async leave(authUser: AuthUser, id: string) {
    if (authUser.companyId === null) throw companyRequired();
    const companyId = await companyInPath(authUser, id);

    await this.db.transaction(async (tx) => {
      await this.roleRepository.lockCompany(companyId, tx);
      const membership = await this.companyRepository.lockMembership(
        companyId,
        authUser.id,
        tx,
      );

      if (membership?.status !== 'active') throw notAMember();

      if (membership.bound) {
        throw new ForbiddenException({
          statusCode: 403,
          error: 'Forbidden',
          message: 'You cannot leave the company your account belongs to',
          code: 'company_bound',
        });
      }

      const held = await this.roleRepository.lockForGrant(
        companyId,
        await this.roleRepository.memberRoleIds(companyId, authUser.id, tx),
        tx,
      );

      if (
        held.some((role) => role.isSystem) &&
        (await this.roleRepository.otherActiveAdmins(companyId, authUser.id, tx)) === 0
      ) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'The company must keep at least one active Admin',
          code: 'last_admin',
        });
      }

      await this.companyRepository.removeMembership(companyId, authUser.id, tx);
    });
  }

  // First step of deleting an account, before its user row is locked: every
  // company it has a membership in, in id order. Inviting takes the same
  // direction (the company, then a membership whose foreign key share-locks
  // the user row), so the two cannot deadlock. Answers the companies locked.
  async lockAccountCompanies(userId: string, tx: Transaction): Promise<string[]> {
    const owned = await this.companyRepository.membershipsOf(userId, tx);

    for (const { companyId } of owned) {
      await this.roleRepository.lockCompany(companyId, tx);
    }

    return owned.map((membership) => membership.companyId);
  }

  // After lockAccountCompanies() and the user row lock, which keeps new
  // memberships out, the memberships are read again: one added in between
  // counts. One in a company not locked throws MembershipsChangedError, so the
  // caller starts again. Refused when a company's invitation created the
  // account (account_bound) or when it is the last active Admin of a company
  // with other active members (last_admin). A company where it is the only
  // active member is deactivated, never deleted. Then every membership goes,
  // with its roles. Each company: membership, then roles, after the company.
  async releaseAccount(userId: string, lockedCompanyIds: string[], tx: Transaction) {
    const owned = await this.companyRepository.membershipsOf(userId, tx);

    if (owned.some(({ companyId }) => !lockedCompanyIds.includes(companyId))) {
      throw new MembershipsChangedError();
    }

    if (owned.some((membership) => membership.bound)) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Your account belongs to a company: ask its Admin',
        code: 'account_bound',
      });
    }

    for (const { companyId, status } of owned) {
      if (status !== 'active') continue;

      await this.companyRepository.lockMembership(companyId, userId, tx);
      const held = await this.roleRepository.lockForGrant(
        companyId,
        await this.roleRepository.memberRoleIds(companyId, userId, tx),
        tx,
      );

      if ((await this.companyRepository.otherActiveMembers(companyId, userId, tx)) === 0) {
        await this.companyRepository.setActive(companyId, false, tx);
        continue;
      }

      if (
        held.some((role) => role.isSystem) &&
        (await this.roleRepository.otherActiveAdmins(companyId, userId, tx)) === 0
      ) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message:
            'You are the last active Admin of a company with other members: appoint another Admin first',
          code: 'last_admin',
        });
      }
    }

    await this.companyRepository.removeMemberships(userId, tx);
  }

  async page(query: ListCompaniesQueryDto) {
    const page = await this.companyRepository
      .page(pageWindow<CompanySort>(query))
      .catch(mapInvalidCursor);

    return { ...page, items: page.items.map((company) => this.withLogoUrl(company)) };
  }

  async findOne(id: string) {
    const company = await this.companyRepository.findById(id);
    if (!company) throw notFound();

    return this.withLogoUrl(company);
  }

  // A slug of a company the caller may not see answers like a missing one, so
  // nobody learns which slugs exist.
  async findBySlug(authUser: AuthUser, slug: string) {
    const company = await this.companyRepository.findBySlug(slug);
    if (!company || !(await this.maySee(authUser, company))) throw notFound();

    return {
      id: company.id,
      slug: company.slug,
      name: company.name,
      logoUrl: this.logoUrl(company.logo),
      redirected: company.slug !== slug,
    };
  }

  async setActive(id: string, active: boolean) {
    const company = await this.companyRepository.setActive(id, active);
    if (!company) throw notFound();

    return this.withLogoUrl(company);
  }

  async mine(userId: string) {
    const companies = await this.roleRepository.memberCompanies(userId);

    return companies.map(({ id, name, slug, logo, roles, isAdmin }) => ({
      id,
      name,
      slug,
      logoUrl: this.logoUrl(logo),
      roles,
      isAdmin,
    }));
  }

  async replaceLogo(authUser: AuthUser, id: string, key: string) {
    const { company, previous } = await discardOnError(
      this.publicFiles,
      key,
      async () => {
        const companyId = await companyInPath(authUser, id);
        const replaced = await this.companyRepository.replaceLogo(companyId, key);
        if (!replaced) throw notFound();

        return replaced;
      },
    );

    await this.deleteLogoFile(previous);

    return this.withLogoUrl(company);
  }

  async removeLogo(authUser: AuthUser, id: string) {
    const companyId = await companyInPath(authUser, id);
    const removed = await this.companyRepository.replaceLogo(companyId, '');
    if (!removed) throw notFound();

    await this.deleteLogoFile(removed.previous);

    return this.withLogoUrl(removed.company);
  }

  private withLogoUrl({ logo, ...company }: Company) {
    return { ...company, logoUrl: this.logoUrl(logo) };
  }

  private logoUrl(logo: string) {
    return logo && this.publicFiles.url(logo);
  }

  private async maySee(authUser: AuthUser, company: Company) {
    if (authUser.isPlatformAdmin) return true;
    if (!company.active) return false;

    return (
      (await this.companyRepository.membershipStatus(company.id, authUser.id)) ===
      'active'
    );
  }

  private async deleteLogoFile(key: string) {
    if (!key) return;

    await this.publicFiles.delete(key).catch((error: unknown) => {
      this.logger.error('Could not delete the previous logo', error);
    });
  }

  private async makeAdmin(companyId: string, userId: string, tx: Transaction) {
    const adminRole = await this.roleRepository.createSystemAdmin(companyId, tx);
    await this.companyRepository.addMembership(
      { companyId, userId, status: 'active' },
      tx,
    );

    await this.roleRepository.grant(companyId, userId, [adminRole], tx);
  }

  // An explicit slug that is taken, now or before, is a 409; a derived one
  // gets the next free suffix, retried when a concurrent insert takes it first.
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
