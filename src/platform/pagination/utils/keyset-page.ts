import { and, type SQL, type SQLWrapper } from 'drizzle-orm';
import {
  InvalidCursorError,
  type Page,
  type PageWindow,
  toPage,
} from '#/platform/pagination/pagination';
import { keyset, orderBy } from '#/platform/pagination/utils/keyset';

// What a list passes keysetPage(): `rows` gets one more row than the page
// (`limit`) so toPage() knows whether another follows; `item` selects the key
// and id of the item with that id, without the list's filters, so an item
// filtered out since the previous page still marks the position.
export interface KeysetList<T, F extends string, K extends SQLWrapper> {
  keys: Record<F, K>;
  id: SQLWrapper;
  filter?: SQL;
  rows: (query: {
    where: SQL | undefined;
    orderBy: SQL[];
    limit: number;
    offset: number;
  }) => PromiseLike<T[]>;
  count: (where: SQL | undefined) => PromiseLike<{ total: number }[]>;
  item: (key: K, id: string) => SQLWrapper & PromiseLike<unknown[]>;
  cursorOf: (row: T) => string;
}

// The page, the total and the cursor item run in parallel; a cursor that is
// not an item of the list is InvalidCursorError.
export async function keysetPage<T, F extends string, K extends SQLWrapper>(
  window: PageWindow<F>,
  list: KeysetList<T, F, K>,
): Promise<Page<T>> {
  const { limit, after, offset, sort } = window;
  const key = list.keys[sort.field];

  const [rows, [{ total }], found] = await Promise.all([
    list.rows({
      where: and(
        list.filter,
        after
          ? keyset(key, list.id, sort.direction, list.item(key, after))
          : undefined,
      ),
      orderBy: orderBy(key, list.id, sort.direction),
      limit: limit + 1,
      offset,
    }),
    list.count(list.filter),
    after ? list.item(key, after) : [],
  ]);

  if (after && found.length === 0) throw new InvalidCursorError();

  return toPage(rows, window, total, list.cursorOf);
}
