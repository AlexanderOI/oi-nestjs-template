import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { memberships } from '#/modules/company/company.schema';
import type { MemberSort } from '#/modules/member/dto/list-members-query.dto';
import { membershipRoles, roles } from '#/modules/role/role.schema';
import { users } from '#/modules/user/user.schema';
import {
  InvalidCursorError,
  type PageWindow,
  toPage,
} from '#/platform/pagination/pagination';
import { keyset, orderBy } from '#/platform/pagination/utils/keyset';
import { contains } from '#/platform/pagination/utils/search';

export interface Member {
  userId: string;
  email: string;
  name: string;
  username: string;
  status: MemberStatus;
  roles: { id: string; name: string }[];
  isAdmin: boolean;
}

export const MEMBER_STATUSES = ['active', 'disabled'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export interface MemberFilter {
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

const sortKeys = {
  createdAt: memberships.createdAt,
  name: sql`lower(${users.name})`,
  email: sql`lower(${users.email})`,
};

@Injectable()
export class MemberRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // `after` must be a member of this company: anyone else, an invited user
  // or another company's member included, is InvalidCursorError.
  async page(
    companyId: string,
    window: PageWindow<MemberSort>,
    { status }: MemberFilter,
  ) {
    const { limit, after, offset, sort, q } = window;
    const key = sortKeys[sort.field];
    const filter = and(
      eq(memberships.companyId, companyId),
      isMember,
      status ? eq(memberships.status, status) : undefined,
      q
        ? or(
            contains(users.name, q),
            contains(users.email, q),
            contains(users.username, q),
          )
        : undefined,
    );
    const afterItem = (userId: string) =>
      this.db
        .select({ key, userId: memberships.userId })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.companyId, companyId),
            eq(memberships.userId, userId),
            isMember,
          ),
        );

    const [rows, [{ total }], found] = await Promise.all([
      this.db
        .select(columns)
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            filter,
            after
              ? keyset(key, memberships.userId, sort.direction, afterItem(after))
              : undefined,
          ),
        )
        .orderBy(...orderBy(key, memberships.userId, sort.direction))
        .limit(limit + 1)
        .offset(offset),
      this.db
        .select({ total: count() })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(filter),
      after ? afterItem(after) : [],
    ]);

    if (after && found.length === 0) throw new InvalidCursorError();

    const page = toPage(rows, window, total, (row) => row.userId);

    return { ...page, items: await this.withRoles(companyId, page.items, this.db) };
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
