import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { memberships } from '#/modules/company/company.schema';
import type { MemberSort } from '#/modules/member/dto/list-members-query.dto';
import { membershipRoles, roles } from '#/modules/role/role.schema';
import { users } from '#/modules/user/user.schema';
import type { PageWindow } from '#/platform/pagination/pagination';
import { keysetPage } from '#/platform/pagination/utils/keyset-page';
import { contains } from '#/platform/pagination/utils/search';

export interface Member {
  userId: string;
  email: string;
  name: string;
  username: string;
  status: MemberStatus;
  bound: boolean;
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
  bound: memberships.bound,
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
    const { q } = window;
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

    const page = await keysetPage(window, {
      keys: sortKeys,
      id: memberships.userId,
      filter,
      rows: ({ where, orderBy, limit, offset }) =>
        this.db
          .select(columns)
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(where)
          .orderBy(...orderBy)
          .limit(limit)
          .offset(offset),
      count: (where) =>
        this.db
          .select({ total: count() })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(where),
      item: (key, userId) =>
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
          ),
      cursorOf: (row) => row.userId,
    });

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
