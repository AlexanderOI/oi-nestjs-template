import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Tablas de la base de datos. Después de cada cambio aquí:
//   bun run db:generate --name=<qué_cambió>
// revisa el SQL generado en ./drizzle y haz commit.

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
