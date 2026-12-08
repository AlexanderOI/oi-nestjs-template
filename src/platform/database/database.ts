import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { relations } from '#/platform/database/relations';

export type Database = NodePgDatabase<typeof relations>;

// Drizzle wraps the driver error, so walk the causes (23505 = unique_violation).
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
