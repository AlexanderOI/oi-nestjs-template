import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database } from '#/database';
import { auditLogs } from '#/modules/audit/audit.schema';

export type NewAuditLog = typeof auditLogs.$inferInsert;

@Injectable()
export class AuditRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insert(values: NewAuditLog): Promise<void> {
    await this.db.insert(auditLogs).values(values);
  }
}
