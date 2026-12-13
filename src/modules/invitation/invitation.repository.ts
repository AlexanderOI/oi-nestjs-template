import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, exists, gt, isNull, sql } from 'drizzle-orm';
import type { Database, Executor, Transaction } from '#/database';
import { companies } from '#/modules/company/company.schema';
import { invitations } from '#/modules/invitation/invitation.schema';
import { users } from '#/modules/user/user.schema';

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

  // Pending and not expired, ordered by id: `after` is the last id of the
  // previous page.
  async page(companyId: string, limit: number, after?: string) {
    const rows: ListedInvitation[] = await this.db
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
          eq(invitations.companyId, companyId),
          live(),
          after ? gt(invitations.id, after) : undefined,
        ),
      )
      .orderBy(asc(invitations.id))
      .limit(limit + 1);
    return {
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    };
  }

  /**
   * Locks the pending invitation until `tx` ends; null when there is none, or
   * when it has expired unless `expired` is true.
   */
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

  /** Null when the email has no pending invitation in the company. */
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

  /**
   * Pending, not expired, in an active company; null otherwise. By token
   * alone: the token is what tells the caller its company.
   */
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
