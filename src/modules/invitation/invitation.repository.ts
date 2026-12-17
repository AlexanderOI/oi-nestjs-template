import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, exists, gt, isNull, sql } from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { companies } from '#/modules/company/company.schema';
import { invitations } from '#/modules/invitation/invitation.schema';
import { users } from '#/modules/user/user.schema';
import {
  InvalidCursorError,
  type PageWindow,
  toPage,
} from '#/platform/pagination/pagination';
import { keyset, orderBy } from '#/platform/pagination/utils/keyset';
import { contains } from '#/platform/pagination/utils/search';

export const INVITATION_SORTS = ['createdAt', 'email'] as const;
export type InvitationSort = (typeof INVITATION_SORTS)[number];

export interface PendingInvitation {
  id: string;
  companyId: string;
  companyName: string;
  email: string;
  roleIds: string[];
  invitedBy: string | null;
}

export interface ListedInvitation {
  id: string;
  email: string;
  roleIds: string[];
  expiresAt: Date;
  createdAt: Date;
  invitedById: string | null;
  invitedByName: string | null;
}

const live = () =>
  and(isNull(invitations.acceptedAt), gt(invitations.expiresAt, sql`now()`));

const pending = (tokenHash: string) =>
  and(eq(invitations.tokenHash, tokenHash), live());

const sortKeys = {
  createdAt: invitations.createdAt,
  email: invitations.email,
};

@Injectable()
export class InvitationRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // A pending invitation is superseded by the next one: its row takes the new
  // token, so the old one is simply unknown. The unique pending index makes a
  // concurrent invite of the same email wait and then replace this one.
  async replacePending(
    data: {
      companyId: string;
      email: string;
      tokenHash: string;
      roleIds: string[];
      invitedBy: string | null;
      expiresAt: Date;
    },
    tx: Transaction,
  ) {
    const [row] = await tx
      .insert(invitations)
      .values(data)
      .onConflictDoUpdate({
        target: [invitations.companyId, invitations.email],
        targetWhere: isNull(invitations.acceptedAt),
        set: {
          tokenHash: data.tokenHash,
          roleIds: data.roleIds,
          invitedBy: data.invitedBy,
          expiresAt: data.expiresAt,
          createdAt: sql`now()`,
        },
      })
      .returning({ id: invitations.id, expiresAt: invitations.expiresAt });

    return row;
  }

  // `after` may be an invitation of the company accepted or expired since the
  // previous page: it still marks the position. Any other id, another
  // company's included, is InvalidCursorError.
  async page(companyId: string, window: PageWindow<InvitationSort>) {
    const { limit, after, offset, sort, q } = window;
    const key = sortKeys[sort.field];
    const filter = and(
      eq(invitations.companyId, companyId),
      live(),
      q ? contains(invitations.email, q) : undefined,
    );
    const afterItem = (id: string) =>
      this.db
        .select({ key, id: invitations.id })
        .from(invitations)
        .where(and(eq(invitations.companyId, companyId), eq(invitations.id, id)));

    const [rows, [{ total }], found] = await Promise.all([
      this.db
        .select({
          id: invitations.id,
          email: invitations.email,
          roleIds: invitations.roleIds,
          expiresAt: invitations.expiresAt,
          createdAt: invitations.createdAt,
          invitedById: users.id,
          invitedByName: users.name,
        })
        .from(invitations)
        .leftJoin(users, eq(users.id, invitations.invitedBy))
        .where(
          and(
            filter,
            after
              ? keyset(key, invitations.id, sort.direction, afterItem(after))
              : undefined,
          ),
        )
        .orderBy(...orderBy(key, invitations.id, sort.direction))
        .limit(limit + 1)
        .offset(offset),
      this.db.select({ total: count() }).from(invitations).where(filter),
      after ? afterItem(after) : [],
    ]);

    if (after && found.length === 0) throw new InvalidCursorError();

    return toPage<ListedInvitation>(rows, window, total, (row) => row.id);
  }

  // Locked until `tx` ends; `expired: true` also finds an expired one.
  async lockPending(
    companyId: string,
    id: string,
    tx: Transaction,
    { expired = false } = {},
  ): Promise<{ email: string; roleIds: string[] } | null> {
    const [row] = await tx
      .select({ email: invitations.email, roleIds: invitations.roleIds })
      .from(invitations)
      .where(
        and(
          eq(invitations.companyId, companyId),
          eq(invitations.id, id),
          expired ? isNull(invitations.acceptedAt) : live(),
        ),
      )
      .for('update');

    return row ?? null;
  }

  async delete(companyId: string, id: string, tx: Transaction) {
    await tx
      .delete(invitations)
      .where(and(eq(invitations.companyId, companyId), eq(invitations.id, id)));
  }

  // Across companies, by email alone: the account behind that address is
  // being deleted. Expired ones go too; accepted ones stay as history.
  async deletePendingTo(email: string, tx: Transaction) {
    await tx
      .delete(invitations)
      .where(
        and(eq(invitations.email, email.toLowerCase()), isNull(invitations.acceptedAt)),
      );
  }

  async pendingRoleIds(
    companyId: string,
    email: string,
    db: Executor = this.db,
  ): Promise<string[] | null> {
    const [row] = await db
      .select({ roleIds: invitations.roleIds })
      .from(invitations)
      .where(
        and(
          eq(invitations.companyId, companyId),
          eq(invitations.email, email),
          isNull(invitations.acceptedAt),
        ),
      );

    return row?.roleIds ?? null;
  }

  // By token alone, unlike the other lookups: the token tells the company.
  async findPending(tokenHash: string): Promise<PendingInvitation | null> {
    const [row] = await this.db
      .select({
        id: invitations.id,
        companyId: invitations.companyId,
        companyName: companies.name,
        email: invitations.email,
        roleIds: invitations.roleIds,
        invitedBy: invitations.invitedBy,
      })
      .from(invitations)
      .innerJoin(companies, eq(companies.id, invitations.companyId))
      .where(and(pending(tokenHash), eq(companies.active, true)));

    return row ?? null;
  }

  // One conditional UPDATE: of concurrent claims, only one gets the row.
  async claim(
    companyId: string,
    tokenHash: string,
    tx: Transaction,
  ): Promise<boolean> {
    const claimed = await tx
      .update(invitations)
      .set({ acceptedAt: sql`now()` })
      .where(
        and(
          pending(tokenHash),
          eq(invitations.companyId, companyId),
          exists(
            tx
              .select({ id: companies.id })
              .from(companies)
              .where(
                and(
                  eq(companies.id, invitations.companyId),
                  eq(companies.active, true),
                ),
              ),
          ),
        ),
      )
      .returning({ id: invitations.id });

    return claimed.length > 0;
  }
}
