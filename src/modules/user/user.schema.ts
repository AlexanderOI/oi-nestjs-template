import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// A deleted account keeps its row and its name, so whatever it created or
// sent still names it; `deleted_at` marks it and nothing signs in as it.
// The lower() indexes serve the company's members list (GET /users) sorted
// by name or email; the key lives here, so they cannot lead with company_id.
export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull().unique(),
    name: text().notNull(),
    username: text().notNull().unique(),
    avatar: text().notNull().default(''),
    verified: boolean().notNull().default(false),
    password: text().notNull(),
    tokenVersion: integer('token_version').notNull().default(0),
    isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('users_lower_name_id_idx').on(sql`lower(${t.name})`, t.id),
    index('users_lower_email_id_idx').on(sql`lower(${t.email})`, t.id),
  ],
);

export type User = Omit<
  typeof users.$inferSelect,
  'password' | 'tokenVersion' | 'isPlatformAdmin' | 'deletedAt'
>;
export type NewUser = typeof users.$inferInsert;
