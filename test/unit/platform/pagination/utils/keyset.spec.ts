import { eq, sql } from 'drizzle-orm';
import { PgDialect, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { contains, escapeLike } from '#/platform/pagination/utils/search';
import { keyset, orderBy } from '#/platform/pagination/utils/keyset';

const items = pgTable('items', { id: uuid().primaryKey(), name: text().notNull() });

const render = (query: Parameters<PgDialect['sqlToQuery']>[0]) =>
  new PgDialect().sqlToQuery(query);

const afterItem = sql`select ${items.name}, ${items.id} from ${items} where ${eq(items.id, 'x')}`;

describe('orderBy', () => {
  it('orders by the key, then by id in the same direction', () => {
    expect(
      orderBy(items.name, items.id, 'asc').map((part) => render(part).sql),
    ).toEqual(['"items"."name" asc', '"items"."id" asc']);
    expect(
      orderBy(items.name, items.id, 'desc').map((part) => render(part).sql),
    ).toEqual(['"items"."name" desc', '"items"."id" desc']);
  });
});

describe('keyset', () => {
  it('keeps the rows after the cursor item in an ascending list', () => {
    expect(render(keyset(items.name, items.id, 'asc', afterItem))).toEqual({
      sql: '("items"."name", "items"."id") > (select "items"."name", "items"."id" from "items" where "items"."id" = $1)',
      params: ['x'],
    });
  });

  it('keeps the rows before it in a descending one', () => {
    expect(render(keyset(items.name, items.id, 'desc', afterItem)).sql).toBe(
      '("items"."name", "items"."id") < (select "items"."name", "items"."id" from "items" where "items"."id" = $1)',
    );
  });
});

describe('contains', () => {
  it('matches part of the column ignoring case, with LIKE wildcards literal', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
    expect(render(contains(items.name, 'a%b'))).toEqual({
      sql: '"items"."name" ilike $1',
      params: ['%a\\%b%'],
    });
  });
});
