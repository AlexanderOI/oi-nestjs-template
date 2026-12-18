import { sql } from 'drizzle-orm';
import { index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companies } from '../company/company.schema.js';
import { users } from '../user/user.schema.js';
import { timestamptz } from '../../platform/database/utils/columns.js';

// Only the hash of the token is stored; the link carries the token.
export const invitations = pgTable(
  'invitations',
  {
    id: uuid().primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    email: text().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    // Granted on acceptance, those still in the company: an array, not a join
    // table, since the user (and so the membership) may not exist yet.
    roleIds: uuid('role_ids').array().notNull().default(sql`'{}'::uuid[]`),
    invitedBy: uuid('invited_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    expiresAt: timestamptz('expires_at').notNull(),
    acceptedAt: timestamptz('accepted_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  // At most one pending invitation per (company, email): resending replaces
  // it. Emails are stored lowercased by InvitationService.
  (t) => [
    index('invitations_company_id_email_idx').on(t.companyId, t.email),
    index('invitations_company_id_created_at_id_idx').on(
      t.companyId,
      t.createdAt,
      t.id,
    ),
    index('invitations_company_id_email_id_idx').on(t.companyId, t.email, t.id),
    uniqueIndex('invitations_pending_company_id_email_key')
      .on(t.companyId, t.email)
      .where(sql`${t.acceptedAt} is null`),
  ],
);
