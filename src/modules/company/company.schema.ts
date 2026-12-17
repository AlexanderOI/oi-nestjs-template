import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.schema.js';
import { timestamptz } from '../../platform/database/utils/columns.js';

export const companies = pgTable(
  'companies',
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    slug: text().notNull().unique(),
    active: boolean().notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('companies_created_by_idx').on(t.createdBy),
    index('companies_created_at_id_idx').on(t.createdAt, t.id),
  ],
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
    index('memberships_company_id_created_at_user_id_idx').on(
      t.companyId,
      t.createdAt,
      t.userId,
    ),
    check(
      'memberships_status_check',
      sql`${t.status} in ('invited', 'active', 'disabled')`,
    ),
  ],
);
