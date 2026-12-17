import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, sql } from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { isUniqueViolation } from '#/platform/database/errors';
import {
  InvalidCursorError,
  type PageWindow,
  toPage,
} from '#/platform/pagination/pagination';
import { keyset, orderBy } from '#/platform/pagination/utils/keyset';
import { contains } from '#/platform/pagination/utils/search';
import type { CompanySort } from '#/modules/company/dto/list-companies-query.dto';
import {
  companies,
  memberships,
  type MembershipStatus,
} from '#/modules/company/company.schema';
import { SlugTakenError } from '#/modules/company/company.errors';

const columns = {
  id: companies.id,
  name: companies.name,
  slug: companies.slug,
  active: companies.active,
  createdAt: companies.createdAt,
};

export interface Company {
  id: string;
  name: string;
  slug: string;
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

  // ON CONFLICT DO NOTHING: null when the slug is taken, without aborting `tx`.
  async insertIfSlugFree(
    data: { name: string; slug: string; createdBy: string },
    tx: Transaction,
  ): Promise<Company | null> {
    const [company] = await tx
      .insert(companies)
      .values(data)
      .onConflictDoNothing({ target: companies.slug })
      .returning(columns);

    return company ?? null;
  }

  // A prefix match: nextFreeSlug() shortens the base to fit its `-n` suffix.
  async slugsLike(base: string, db: Executor = this.db): Promise<Set<string>> {
    const prefix = base.slice(0, 40);
    const rows = await db
      .select({ slug: companies.slug })
      .from(companies)
      .where(sql`starts_with(${companies.slug}, ${prefix})`);

    return new Set(rows.map((row) => row.slug));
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
    const { limit, after, offset, sort, q } = window;
    const key = sortKeys[sort.field];
    const filter = q ? contains(companies.name, q) : undefined;
    const afterItem = (id: string) =>
      this.db
        .select({ key, id: companies.id })
        .from(companies)
        .where(eq(companies.id, id));

    const [rows, [{ total }], found] = await Promise.all([
      this.db
        .select(columns)
        .from(companies)
        .where(
          and(
            filter,
            after
              ? keyset(key, companies.id, sort.direction, afterItem(after))
              : undefined,
          ),
        )
        .orderBy(...orderBy(key, companies.id, sort.direction))
        .limit(limit + 1)
        .offset(offset),
      this.db.select({ total: count() }).from(companies).where(filter),
      after ? afterItem(after) : [],
    ]);

    if (after && found.length === 0) throw new InvalidCursorError();

    return toPage(rows, window, total, (row) => row.id);
  }

  async update(
    id: string,
    changes: { name?: string; slug?: string },
  ): Promise<Company | null> {
    if (changes.name === undefined && changes.slug === undefined) {
      return this.findById(id);
    }

    try {
      const [company] = await this.db
        .update(companies)
        .set(changes)
        .where(eq(companies.id, id))
        .returning(columns);

      return company ?? null;
    } catch (error) {
      if (isUniqueViolation(error)) throw new SlugTakenError({ cause: error });
      throw error;
    }
  }

  async setActive(id: string, active: boolean): Promise<Company | null> {
    const [company] = await this.db
      .update(companies)
      .set({ active })
      .where(eq(companies.id, id))
      .returning(columns);

    return company ?? null;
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
  // by an invitation. True when it ends up active.
  async activateMembership(
    companyId: string,
    userId: string,
    invitedBy: string | null,
    tx: Transaction,
  ): Promise<boolean> {
    await tx
      .insert(memberships)
      .values({ companyId, userId, status: 'active', invitedBy })
      .onConflictDoUpdate({
        target: [memberships.companyId, memberships.userId],
        set: { status: 'active' },
        setWhere: eq(memberships.status, 'invited'),
      });

    return (await this.membershipStatus(companyId, userId, tx)) === 'active';
  }
}
