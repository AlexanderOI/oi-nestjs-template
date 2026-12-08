import {
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  name: text().notNull(),
  username: text().notNull().unique(),
  avatar: text().notNull().default(''),
  verified: boolean().notNull().default(false),
  password: text().notNull(),
  // Bumped to invalidate every access token issued before (they carry it as `ver`).
  tokenVersion: integer('token_version').notNull().default(0),
  // Sees and manages every company; not a company role.
  isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type User = Omit<
  typeof users.$inferSelect,
  'password' | 'tokenVersion' | 'isPlatformAdmin'
>;
export type NewUser = typeof users.$inferInsert;
