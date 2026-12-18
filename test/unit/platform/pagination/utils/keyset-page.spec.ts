import { PGlite } from '@electric-sql/pglite';
import { count, eq, sql } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import {
  InvalidCursorError,
  type PageWindow,
} from '#/platform/pagination/pagination';
import { keysetPage } from '#/platform/pagination/utils/keyset-page';

const items = pgTable('items', {
  id: uuid().primaryKey(),
  name: text().notNull(),
  hidden: text().notNull().default('no'),
});

const ids = Array.from(
  { length: 5 },
  (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`,
);

// A list of items sorted by name (ignoring case) or id, with a filter on
// `hidden`, built only from what a repository passes the helper.
describe('keysetPage', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle>;

  beforeAll(async () => {
    client = new PGlite();
    db = drizzle({ client });
    await db.execute(
      sql`create table items (id uuid primary key, name text not null, hidden text not null default 'no')`,
    );
    await db.insert(items).values([
      { id: ids[0], name: 'b' },
      { id: ids[1], name: 'A' },
      { id: ids[2], name: 'c', hidden: 'yes' },
      { id: ids[3], name: 'B' },
      { id: ids[4], name: 'd' },
    ]);
  });

  afterAll(async () => {
    await client.close();
  });

  const list = (window: PageWindow<'name' | 'createdAt'>) =>
    keysetPage(window, {
      keys: { createdAt: items.id, name: sql`lower(${items.name})` },
      id: items.id,
      filter: eq(items.hidden, 'no'),
      rows: ({ where, orderBy, limit, offset }) =>
        db
          .select({ id: items.id, name: items.name })
          .from(items)
          .where(where)
          .orderBy(...orderBy)
          .limit(limit)
          .offset(offset),
      count: (where) => db.select({ total: count() }).from(items).where(where),
      item: (key, id) =>
        db.select({ key, id: items.id }).from(items).where(eq(items.id, id)),
      cursorOf: (row) => row.id,
    });

  const window = (
    overrides: Partial<PageWindow<'name' | 'createdAt'>> = {},
  ): PageWindow<'name' | 'createdAt'> => ({
    limit: 2,
    offset: 0,
    sort: { field: 'name', direction: 'asc' },
    ...overrides,
  });

  it('answers the first page in the key order, ties by id, with the filtered total', async () => {
    expect(await list(window())).toEqual({
      items: [
        { id: ids[1], name: 'A' },
        { id: ids[0], name: 'b' },
      ],
      nextCursor: ids[0],
      total: 4,
    });
  });

  it('continues past the cursor item, in either direction', async () => {
    expect(await list(window({ after: ids[0] }))).toEqual({
      items: [
        { id: ids[3], name: 'B' },
        { id: ids[4], name: 'd' },
      ],
      nextCursor: null,
      total: 4,
    });
    expect(
      await list(
        window({ after: ids[3], sort: { field: 'name', direction: 'desc' } }),
      ),
    ).toEqual({
      items: [
        { id: ids[0], name: 'b' },
        { id: ids[1], name: 'A' },
      ],
      nextCursor: null,
      total: 4,
    });
  });

  it('keeps the position of a cursor item the filter leaves out', async () => {
    const page = await list(window({ after: ids[2] }));

    expect(page.items).toEqual([{ id: ids[4], name: 'd' }]);
  });

  it('applies the offset of a page number', async () => {
    const page = await list(window({ offset: 2 }));

    expect(page.items.map((row) => row.id)).toEqual([ids[3], ids[4]]);
  });

  it('throws InvalidCursorError when the cursor is not an item of the list', async () => {
    await expect(
      list(window({ after: '00000000-0000-4000-8000-000000000099' })),
    ).rejects.toBeInstanceOf(InvalidCursorError);
  });
});
