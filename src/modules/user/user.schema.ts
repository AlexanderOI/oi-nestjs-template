import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// A deleted account keeps its row and its name, so whatever it created or
// sent still names it; `deleted_at` marks it and nothing signs in as it.
export const users = pgTable('users', {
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
});

export type User = Omit<
  typeof users.$inferSelect,
  'password' | 'tokenVersion' | 'isPlatformAdmin' | 'deletedAt'
>;
export type NewUser = typeof users.$inferInsert;
