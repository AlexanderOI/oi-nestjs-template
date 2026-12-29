import { index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { companies } from '../company/company.schema.js';
import { users } from '../user/user.schema.js';
import { timestamptz } from '../../platform/database/utils/columns.js';

// Insert only, except that deleting an account clears its email from the rows
// that held it. `created_at` is when the action happened, so it has no default.
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    companyId: uuid('company_id').references(() => companies.id, {
      onDelete: 'cascade',
    }),
    action: text().notNull(),
    description: text().notNull(),
    entityId: text('entity_id'),
    before: jsonb(),
    after: jsonb(),
    createdAt: timestamptz('created_at').notNull(),
  },
  (t) => [
    index('audit_logs_company_id_created_at_id_idx').on(
      t.companyId,
      t.createdAt,
      t.id,
    ),
    index('audit_logs_company_id_user_id_created_at_idx').on(
      t.companyId,
      t.userId,
      t.createdAt,
    ),
  ],
);
