import {
  boolean,
  index,
  integer,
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
  // Bumped to invalidate every access token issued before (they carry it as `ver`).
  tokenVersion: integer('token_version').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type User = Omit<typeof users.$inferSelect, 'password' | 'tokenVersion'>;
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

export const emailTokens = pgTable(
  'email_tokens',
  {
    id: text().primaryKey(),
    purpose: text().$type<'password-reset' | 'email-verification'>().notNull(),
    userId: text('user_id').notNull(),
    email: text().notNull(),
    fingerprint: text(),
    createdAt: timestamptz('created_at').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [
    index('email_tokens_user_id_purpose_idx').on(t.userId, t.purpose),
    index('email_tokens_expires_at_idx').on(t.expiresAt),
  ],
);
