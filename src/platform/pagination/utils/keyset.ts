import { asc, desc, type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import type { SortDirection } from '#/platform/pagination/pagination';

export function orderBy(
  key: SQLWrapper,
  id: SQLWrapper,
  direction: SortDirection,
): SQL[] {
  const by = direction === 'asc' ? asc : desc;

  return [by(key), by(id)];
}

// The rows past the cursor item in that order: `afterItem` selects its key
// and id, so a tie on the key is broken by the id in the same direction.
export function keyset(
  key: SQLWrapper,
  id: SQLWrapper,
  direction: SortDirection,
  afterItem: SQLWrapper,
): SQL {
  const past = direction === 'asc' ? sql.raw('>') : sql.raw('<');

  return sql`(${key}, ${id}) ${past} (${afterItem})`;
}
