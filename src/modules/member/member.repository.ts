import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { memberships } from '#/modules/company/company.schema';
import { membershipRoles, roles } from '#/modules/role/role.schema';
import { users } from '#/modules/user/user.schema';

export interface Member {
  userId: string;
  email: string;
  name: string;
  username: string;
  status: MemberStatus;
  /** The system Admin role first, then by name. */
  roles: { id: string; name: string }[];
  isAdmin: boolean;
}

// An invited membership is not a member yet: it lives under /users/invitations,
// the same as an invitation to an email without an account.
export const MEMBER_STATUSES = ['active', 'disabled'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export interface MemberFilter {
  limit: number;
  after?: string;
  q?: string;
  status?: MemberStatus;
}

const columns = {
  userId: memberships.userId,
  email: users.email,
  name: users.name,
  username: users.username,
  status: sql<MemberStatus>`${memberships.status}`,
};

const isMember = ne(memberships.status, 'invited');

type MemberRow = Omit<Member, 'roles' | 'isAdmin'>;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class MemberRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // Ordered by user id: `after` is the last id of the previous page.
  async page(companyId: string, { limit, after, q, status }: MemberFilter) {
    const pattern = q ? `%${escapeLike(q)}%` : undefined;
    const rows = await this.db
      .select(columns)
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.companyId, companyId),
          isMember,
          status ? eq(memberships.status, status) : undefined,
          after ? gt(memberships.userId, after) : undefined,
          pattern
            ? or(
                ilike(users.name, pattern),
                ilike(users.email, pattern),
                ilike(users.username, pattern),
              )
            : undefined,
        ),
      )
      .orderBy(asc(memberships.userId))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      items: await this.withRoles(companyId, page, this.db),
      nextCursor: rows.length > limit ? rows[limit - 1].userId : null,
    };
  }

  async findOne(
    companyId: string,
    userId: string,
    db: Executor = this.db,
  ): Promise<Member | null> {
    const rows = await db
      .select(columns)
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, userId),
          isMember,
        ),
      );
    return (await this.withRoles(companyId, rows, db))[0] ?? null;
  }

  /** Locks the membership until `tx` ends; null when there is none or it is invited. */
  async lockStatus(
    companyId: string,
    userId: string,
    tx: Transaction,
  ): Promise<MemberStatus | null> {
    const [row] = await tx
      .select({ status: columns.status })
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, userId),
          isMember,
        ),
      )
      .for('no key update');
    return row?.status ?? null;
  }

  async setStatus(
    companyId: string,
    userId: string,
    status: MemberStatus,
    tx: Transaction,
  ) {
    await tx
      .update(memberships)
      .set({ status })
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, userId),
        ),
      );
  }

  /** Active members other than `userId` holding the company's system role. */
  async otherActiveAdmins(
    companyId: string,
    userId: string,
    tx: Transaction,
  ): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(memberships)
      .innerJoin(
        membershipRoles,
        and(
          eq(membershipRoles.companyId, memberships.companyId),
          eq(membershipRoles.userId, memberships.userId),
        ),
      )
      .innerJoin(
        roles,
        and(
          eq(roles.id, membershipRoles.roleId),
          eq(roles.companyId, membershipRoles.companyId),
        ),
      )
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.status, 'active'),
          ne(memberships.userId, userId),
          eq(roles.isSystem, true),
        ),
      );
    return row.n;
  }

  private async withRoles(
    companyId: string,
    rows: MemberRow[],
    db: Executor,
  ): Promise<Member[]> {
    if (rows.length === 0) return [];
    const held = await db
      .select({
        userId: membershipRoles.userId,
        id: roles.id,
        name: roles.name,
        isSystem: roles.isSystem,
      })
      .from(membershipRoles)
      .innerJoin(
        roles,
        and(
          eq(roles.id, membershipRoles.roleId),
          eq(roles.companyId, membershipRoles.companyId),
        ),
      )
      .where(
        and(
          eq(membershipRoles.companyId, companyId),
          inArray(
            membershipRoles.userId,
            rows.map((row) => row.userId),
          ),
        ),
      )
      .orderBy(desc(roles.isSystem), sql`lower(${roles.name})`, asc(roles.id));
    return rows.map((row) => {
      const mine = held.filter((role) => role.userId === row.userId);
      return {
        ...row,
        roles: mine.map(({ id, name }) => ({ id, name })),
        isAdmin: mine.some((role) => role.isSystem),
      };
    });
  }
}
