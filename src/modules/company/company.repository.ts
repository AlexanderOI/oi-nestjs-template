import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { isUniqueViolation } from '#/platform/database/errors';
import type { PageWindow } from '#/platform/pagination/pagination';
import { keysetPage } from '#/platform/pagination/utils/keyset-page';
import { contains } from '#/platform/pagination/utils/search';
import type { CompanySort } from '#/modules/company/dto/list-companies-query.dto';
import {
  companies,
  companySlugs,
  memberships,
  type MembershipStatus,
} from '#/modules/company/company.schema';
import { SlugTakenError } from '#/modules/company/company.errors';

const columns = {
  id: companies.id,
  name: companies.name,
  slug: companies.slug,
  logo: companies.logo,
  active: companies.active,
  createdAt: companies.createdAt,
};

export interface Company {
  id: string;
  name: string;
  slug: string;
  logo: string;
  active: boolean;
  createdAt: Date;
}

const sortKeys = {
  createdAt: companies.createdAt,
  name: sql`lower(${companies.name})`,
};

@Injectable()
export class CompanyRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // Inserts the company and reserves its slug in a savepoint: null when the
  // slug is taken, now or in the past, without aborting `tx`.
  async insertIfSlugFree(
    data: { name: string; slug: string; createdBy: string },
    tx: Transaction,
  ): Promise<Company | null> {
    try {
      return await tx.transaction(async (savepoint) => {
        const [company] = await savepoint
          .insert(companies)
          .values(data)
          .returning(columns);

        if (!(await this.reserveSlug(company.slug, company.id, savepoint))) {
          throw new SlugTakenError();
        }

        return company;
      });
    } catch (error) {
      if (error instanceof SlugTakenError || isUniqueViolation(error)) {
        return null;
      }

      throw error;
    }
  }

  // A prefix match among current and earlier slugs: nextFreeSlug() shortens
  // the base to fit its `-n` suffix.
  async slugsLike(base: string, db: Executor = this.db): Promise<Set<string>> {
    const prefix = base.slice(0, 40);
    const [current, reserved] = await Promise.all([
      db
        .select({ slug: companies.slug })
        .from(companies)
        .where(sql`starts_with(${companies.slug}, ${prefix})`),
      db
        .select({ slug: companySlugs.slug })
        .from(companySlugs)
        .where(sql`starts_with(${companySlugs.slug}, ${prefix})`),
    ]);

    return new Set([...current, ...reserved].map((row) => row.slug));
  }

  // The company whose current or earlier slug it is, only when the viewer may
  // see it: the platform admin, or an active member of the active company.
  // One query of the same shape whether the slug exists, is hidden or is
  // visible, so its timing does not tell them apart.
  async findVisibleBySlug(
    slug: string,
    viewer: { id: string; isPlatformAdmin: boolean },
  ): Promise<Company | null> {
    const [company] = await this.db
      .select(columns)
      .from(companies)
      .leftJoin(
        memberships,
        and(
          eq(memberships.companyId, companies.id),
          eq(memberships.userId, viewer.id),
          eq(memberships.status, 'active'),
        ),
      )
      .where(
        and(
          or(
            eq(companies.slug, slug),
            inArray(
              companies.id,
              this.db
                .select({ id: companySlugs.companyId })
                .from(companySlugs)
                .where(eq(companySlugs.slug, slug)),
            ),
          ),
          or(
            sql`${viewer.isPlatformAdmin}::boolean`,
            and(eq(companies.active, true), isNotNull(memberships.userId)),
          ),
        ),
      )
      .orderBy(desc(sql`${companies.slug} = ${slug}`))
      .limit(1);

    return company ?? null;
  }

  async countCreatedBy(userId: string, tx: Transaction): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(companies)
      .where(eq(companies.createdBy, userId));

    return row.n;
  }

  async findById(id: string, db: Executor = this.db): Promise<Company | null> {
    const [company] = await db
      .select(columns)
      .from(companies)
      .where(eq(companies.id, id));

    return company ?? null;
  }

  async page(window: PageWindow<CompanySort>) {
    return keysetPage(window, {
      keys: sortKeys,
      id: companies.id,
      filter: window.q ? contains(companies.name, window.q) : undefined,
      rows: ({ where, orderBy, limit, offset }) =>
        this.db
          .select(columns)
          .from(companies)
          .where(where)
          .orderBy(...orderBy)
          .limit(limit)
          .offset(offset),
      count: (where) =>
        this.db.select({ total: count() }).from(companies).where(where),
      item: (key, id) =>
        this.db
          .select({ key, id: companies.id })
          .from(companies)
          .where(eq(companies.id, id)),
      cursorOf: (row) => row.id,
    });
  }

  // Updates companies before reserving in company_slugs, the order create
  // takes its locks in, so a create and a rename to one slug cannot deadlock.
  // The previous slug is reserved too, for a company created before the slug
  // history; one of its own earlier slugs is already reserved for it. A slug
  // another company holds rolls the whole update back.
  async update(
    id: string,
    changes: { name?: string; slug?: string },
  ): Promise<{ company: Company; previous: Company } | null> {
    if (changes.name === undefined && changes.slug === undefined) {
      const company = await this.findById(id);

      return company && { company, previous: company };
    }

    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select(columns)
        .from(companies)
        .where(eq(companies.id, id))
        .for('update');
      if (!current) return null;

      const company = await tx
        .update(companies)
        .set(changes)
        .where(eq(companies.id, id))
        .returning(columns)
        .then(([updated]) => updated)
        .catch((error: unknown) => {
          if (isUniqueViolation(error)) throw new SlugTakenError({ cause: error });
          throw error;
        });

      if (changes.slug !== undefined && changes.slug !== current.slug) {
        await this.reserveSlug(current.slug, id, tx);

        if (!(await this.reserveSlug(changes.slug, id, tx))) {
          throw new SlugTakenError();
        }
      }

      return { company, previous: current };
    });
  }

  async replaceLogo(
    id: string,
    logo: string,
  ): Promise<{ company: Company; previous: string } | null> {
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select({ logo: companies.logo })
        .from(companies)
        .where(eq(companies.id, id))
        .for('update');
      if (!current) return null;

      const [company] = await tx
        .update(companies)
        .set({ logo })
        .where(eq(companies.id, id))
        .returning(columns);

      return { company, previous: current.logo };
    });
  }

  // Null when there is no such company or it already was so.
  async setActive(
    id: string,
    active: boolean,
    db: Executor = this.db,
  ): Promise<Company | null> {
    const [company] = await db
      .update(companies)
      .set({ active })
      .where(and(eq(companies.id, id), ne(companies.active, active)))
      .returning(columns);

    return company ?? null;
  }

  // True when the slug is now reserved for the company, newly or already;
  // false when another company holds it. A concurrent reservation of the same
  // slug waits for this transaction.
  private async reserveSlug(
    slug: string,
    companyId: string,
    db: Executor,
  ): Promise<boolean> {
    const reserved = await db
      .insert(companySlugs)
      .values({ slug, companyId })
      .onConflictDoUpdate({
        target: companySlugs.slug,
        set: { companyId },
        setWhere: eq(companySlugs.companyId, companyId),
      })
      .returning({ slug: companySlugs.slug });

    return reserved.length > 0;
  }

  async membershipStatus(
    companyId: string,
    userId: string,
    db: Executor = this.db,
  ): Promise<MembershipStatus | null> {
    const [row] = await db
      .select({ status: memberships.status })
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, userId),
        ),
      );

    return row?.status ?? null;
  }

  // FOR UPDATE: the membership is about to be deleted. Take it after
  // RoleRepository.lockCompany() and before any role lock.
  async lockMembership(
    companyId: string,
    userId: string,
    tx: Transaction,
  ): Promise<{ status: MembershipStatus; bound: boolean } | null> {
    const [row] = await tx
      .select({ status: memberships.status, bound: memberships.bound })
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, userId),
        ),
      )
      .for('update');

    return row ?? null;
  }

  // Its membership_roles rows go with it (cascade).
  async removeMembership(companyId: string, userId: string, tx: Transaction) {
    await tx
      .delete(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, userId),
        ),
      );
  }

  // Every company the user has a membership in, whatever its status, ordered
  // by company so concurrent callers lock companies in one order.
  async membershipsOf(
    userId: string,
    tx: Transaction,
  ): Promise<{ companyId: string; status: MembershipStatus; bound: boolean }[]> {
    return tx
      .select({
        companyId: memberships.companyId,
        status: memberships.status,
        bound: memberships.bound,
      })
      .from(memberships)
      .where(eq(memberships.userId, userId))
      .orderBy(asc(memberships.companyId));
  }

  // Run after RoleRepository.lockCompany(), which the member routes also take
  // before changing a status.
  async otherActiveMembers(
    companyId: string,
    userId: string,
    tx: Transaction,
  ): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.status, 'active'),
          ne(memberships.userId, userId),
        ),
      );

    return row.n;
  }

  // Every membership of the user, in every company; their membership_roles
  // rows go with them (cascade).
  async removeMemberships(userId: string, tx: Transaction) {
    await tx.delete(memberships).where(eq(memberships.userId, userId));
  }

  async addMembership(
    data: {
      companyId: string;
      userId: string;
      status: MembershipStatus;
      invitedBy?: string | null;
    },
    tx: Transaction,
  ) {
    await tx.insert(memberships).values(data).onConflictDoNothing();
  }

  async removeInvitedMembership(
    companyId: string,
    userId: string,
    tx: Transaction,
  ) {
    await tx
      .delete(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, userId),
          eq(memberships.status, 'invited'),
        ),
      );
  }

  async removeInvitedMemberships(userId: string, tx: Transaction) {
    await tx
      .delete(memberships)
      .where(
        and(eq(memberships.userId, userId), eq(memberships.status, 'invited')),
      );
  }

  // Only an invited membership turns active: a disabled one is not reactivated
  // by an invitation. `bound` is set only on a new row: an invited one belongs
  // to an account that existed before. True when it ends up active.
  async activateMembership(
    companyId: string,
    userId: string,
    { invitedBy, bound }: { invitedBy: string | null; bound: boolean },
    tx: Transaction,
  ): Promise<boolean> {
    await tx
      .insert(memberships)
      .values({ companyId, userId, status: 'active', invitedBy, bound })
      .onConflictDoUpdate({
        target: [memberships.companyId, memberships.userId],
        set: { status: 'active' },
        setWhere: eq(memberships.status, 'invited'),
      });

    return (await this.membershipStatus(companyId, userId, tx)) === 'active';
  }
}
