import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, gte, lt } from 'drizzle-orm';
import type { Database } from '#/database';
import { auditLogs } from '#/modules/audit/audit.schema';
import { users } from '#/modules/user/user.schema';
import type { PageWindow } from '#/platform/pagination/pagination';
import { keysetPage } from '#/platform/pagination/utils/keyset-page';

export type NewAuditLog = typeof auditLogs.$inferInsert;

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

@Injectable()
export class AuditRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insert(values: NewAuditLog): Promise<void> {
    await this.db.insert(auditLogs).values(values);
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
