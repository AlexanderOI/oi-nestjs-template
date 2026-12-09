import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.schema.js';
import { timestamptz } from '../../platform/database/columns.js';

export const companies = pgTable(
  'companies',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    slug: text().notNull().unique(),
    active: boolean().notNull().default(true),
    // Counts towards MAX_COMPANIES_PER_USER; null once that user is deleted.
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('companies_created_by_idx').on(t.createdBy)],
);

export const MEMBERSHIP_STATUSES = ['invited', 'active', 'disabled'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

// Text with a check rather than a pgEnum: a new status is a constraint swap,
// not an ALTER TYPE that can't run inside the migration's transaction.
export const memberships = pgTable(
  'memberships',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text().$type<MembershipStatus>().notNull(),
    invitedBy: uuid('invited_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.userId] }),
    index('memberships_user_id_idx').on(t.userId),
    check(
      'memberships_status_check',
      sql`${t.status} in ('invited', 'active', 'disabled')`,
    ),
  ],
);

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
    uniqueIndex('invitations_pending_company_id_email_key')
      .on(t.companyId, t.email)
      .where(sql`${t.acceptedAt} is null`),
  ],
);
