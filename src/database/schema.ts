import {
  boolean,
  index,
  jsonb,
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
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type User = Omit<typeof users.$inferSelect, 'password'>;
export type NewUser = typeof users.$inferInsert;

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date' });

// No foreign key on user_id: the package contract tests use arbitrary ids.
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: text().primaryKey(),
    familyId: text('family_id').notNull(),
    userId: text('user_id').notNull(),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
    familyExpiresAt: timestamptz('family_expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    claims: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [
    index('refresh_tokens_family_id_idx').on(t.familyId),
    index('refresh_tokens_user_id_idx').on(t.userId),
    index('refresh_tokens_family_expires_at_idx').on(t.familyExpiresAt),
  ],
);

// Separate table so a revocation also covers tokens of the family saved later.
export const revokedRefreshTokenFamilies = pgTable(
  'revoked_refresh_token_families',
  {
    familyId: text('family_id').primaryKey(),
    revokedAt: timestamptz('revoked_at').notNull().defaultNow(),
  },
);
