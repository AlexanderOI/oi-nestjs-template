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
    logo: text().notNull().default(''),
    active: boolean().notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('companies_created_by_idx').on(t.createdBy),
    index('companies_created_at_id_idx').on(t.createdAt, t.id),
    index('companies_lower_name_id_idx').on(sql`lower(${t.name})`, t.id),
  ],
);

// Every slug a company has had, its current one included: a slug stays
// reserved for its company forever, so an old link never leads to another
// company. The primary key is what refuses a slug to a second company, and
// the companies_reserve_slug trigger (a custom migration) reserves the slugs
// of any write to companies, the app's or not.
export const companySlugs = pgTable(
  'company_slugs',
  {
    slug: text().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('company_slugs_company_id_idx').on(t.companyId)],
);

export const MEMBERSHIP_STATUSES = ['invited', 'active', 'disabled'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

// Text with a check rather than a pgEnum: a new status is a constraint swap,
// not an ALTER TYPE that can't run inside the migration's transaction.
// `bound`: the company's invitation created the account, which therefore
// belongs to it and cannot leave it.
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
    bound: boolean().notNull().default(false),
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
