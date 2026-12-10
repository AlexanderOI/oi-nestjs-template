import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, gt, sql } from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { isUniqueViolation } from '#/platform/database/errors';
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

@Injectable()
export class CompanyRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Null when the slug is taken; never aborts `tx`. */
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

  /** Slugs in use that could collide with the base or its `-n` suffixes. */
  async slugsLike(base: string, db: Executor = this.db): Promise<Set<string>> {
    // nextFreeSlug() shortens the base to fit the suffix: match on a prefix.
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

  // Ordered by id: `after` is the last id of the previous page.
  async page(limit: number, after?: string) {
    const rows = await this.db
      .select(columns)
      .from(companies)
      .where(after ? gt(companies.id, after) : undefined)
      .orderBy(asc(companies.id))
      .limit(limit + 1);
    return {
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    };
  }

  /** @throws SlugTakenError when the new slug is taken. */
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

  // Only an invited membership: an active or disabled one stays.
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

  // Every company: an account whose email changed is no longer the one its
  // invitations were sent to.
  async removeInvitedMemberships(userId: string, tx: Transaction) {
    await tx
      .delete(memberships)
      .where(
        and(eq(memberships.userId, userId), eq(memberships.status, 'invited')),
      );
  }

  // An invited membership becomes active; an active one stays; a disabled
  // one is not reactivated by an invitation. True when it ends up active.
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
