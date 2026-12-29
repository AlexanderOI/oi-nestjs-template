import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  eq,
  gte,
  inArray,
  lt,
  lte,
  max,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '#/database';
import { AuditAction } from '#/modules/audit/audit-actions';
import { auditLogs } from '#/modules/audit/audit.schema';
import {
  type HeldAddress,
  heldAddresses,
} from '#/modules/audit/utils/held-addresses';
import { type User, users } from '#/modules/user/user.schema';
import type { PageWindow } from '#/platform/pagination/pagination';
import { keysetPage } from '#/platform/pagination/utils/keyset-page';

export type NewAuditLog = typeof auditLogs.$inferInsert;

export type DeletedAccount = Pick<User, 'id' | 'email' | 'createdAt'>;

export interface AuditLogFilter {
  action?: string;
  userId?: string;
  from?: Date;
  to?: Date;
}

const columns = {
  id: auditLogs.id,
  action: auditLogs.action,
  description: auditLogs.description,
  user: { id: users.id, name: users.name },
  entityId: auditLogs.entityId,
  before: auditLogs.before,
  after: auditLogs.after,
  createdAt: auditLogs.createdAt,
};

const INVITATION_ACTIONS = [
  AuditAction.INVITE_USER,
  AuditAction.RESEND_INVITATION,
  AuditAction.CANCEL_INVITATION,
];

const recordedEmail = sql`coalesce(${auditLogs.after} ->> 'email', ${auditLogs.before} ->> 'email')`;

const withoutEmail = (
  column: typeof auditLogs.before | typeof auditLogs.after,
) => sql`jsonb_set(${column}, '{email}', 'null', false)`;

@Injectable()
export class AuditRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insert(values: NewAuditLog): Promise<void> {
    await this.db.insert(auditLogs).values(values);
  }

  // Across companies, by account: it is being deleted. The addresses it has had
  // become null in its own records and in the invitations sent to them.
  async forgetEmails(account: DeletedAccount, tx: Transaction): Promise<void> {
    const own = (action: AuditAction) =>
      and(eq(auditLogs.userId, account.id), eq(auditLogs.action, action));

    const changes = await tx
      .select({
        previousEmail: sql<string>`${auditLogs.before} ->> 'email'`,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(own(AuditAction.CHANGE_EMAIL))
      .orderBy(auditLogs.createdAt, auditLogs.id);

    await tx
      .update(auditLogs)
      .set({
        before: withoutEmail(auditLogs.before),
        after: withoutEmail(auditLogs.after),
      })
      .where(
        or(
          own(AuditAction.CHANGE_EMAIL),
          own(AuditAction.ACCEPT_INVITATION),
          and(
            inArray(auditLogs.action, INVITATION_ACTIONS),
            or(
              ...heldAddresses(account, changes).map((held) =>
                this.invitedAt(held, account.id, tx),
              ),
            ),
          ),
        ),
      );
  }

  // Invitations sent to an address while the account held it, or before unless
  // they were for an account that left the address in between. Later ones are
  // for whoever took it next. A cancellation counts as of its invitation.
  private invitedAt(
    { email, from, until }: HeldAddress,
    userId: string,
    tx: Transaction,
  ) {
    const sent = alias(auditLogs, 'sent');
    const lastSent = tx
      .select({ at: max(sent.createdAt) })
      .from(sent)
      .where(
        and(
          eq(sent.entityId, auditLogs.entityId),
          inArray(sent.action, [
            AuditAction.INVITE_USER,
            AuditAction.RESEND_INVITATION,
          ]),
          lte(sent.createdAt, auditLogs.createdAt),
        ),
      );
    const sentAt = sql`coalesce((${lastSent}), ${auditLogs.createdAt})`;

    const left = alias(auditLogs, 'left_address');
    const previousHolder = tx
      .select({ id: left.id })
      .from(left)
      .where(
        and(
          eq(left.action, AuditAction.CHANGE_EMAIL),
          sql`${left.userId} is distinct from ${userId}`,
          eq(sql`${left.before} ->> 'email'`, email),
          gte(left.createdAt, sentAt),
          lte(left.createdAt, from),
        ),
      );

    return and(
      eq(recordedEmail, email),
      until ? lte(sentAt, sql.param(until, auditLogs.createdAt)) : undefined,
      notExists(previousHolder),
    );
  }

  page(
    companyId: string,
    window: PageWindow,
    { action, userId, from, to }: AuditLogFilter,
  ) {
    const filter = and(
      eq(auditLogs.companyId, companyId),
      action ? eq(auditLogs.action, action) : undefined,
      userId ? eq(auditLogs.userId, userId) : undefined,
      from ? gte(auditLogs.createdAt, from) : undefined,
      to ? lt(auditLogs.createdAt, to) : undefined,
    );

    return keysetPage(window, {
      keys: { createdAt: auditLogs.createdAt },
      id: auditLogs.id,
      filter,
      rows: ({ where, orderBy, limit, offset }) =>
        this.db
          .select(columns)
          .from(auditLogs)
          .leftJoin(users, eq(users.id, auditLogs.userId))
          .where(where)
          .orderBy(...orderBy)
          .limit(limit)
          .offset(offset),
      count: (where) =>
        this.db.select({ total: count() }).from(auditLogs).where(where),
      item: (key, id) =>
        this.db
          .select({ key, id: auditLogs.id })
          .from(auditLogs)
          .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.id, id))),
      cursorOf: (row) => row.id,
    });
  }
}
