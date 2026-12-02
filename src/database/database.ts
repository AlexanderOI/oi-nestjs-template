import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { relations } from '#/database/relations';

/** Tipo de la base inyectada con `@InjectDrizzle()`. */
export type Database = NodePgDatabase<typeof relations>;

/** Drizzle envuelve el error del driver: recorre las causas. PostgreSQL usa 23505. */
export function isUniqueViolation(error: unknown): boolean {
  for (
    let e = error as { code?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  ) {
    if (e.code === '23505') return true;
  }
  return false;
}
