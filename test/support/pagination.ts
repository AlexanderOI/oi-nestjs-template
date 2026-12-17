import type request from 'supertest';

export interface PageBody<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

/**
 * Follows `nextCursor` from the first page to the last and returns the ids
 * of every item in the order the pages gave them. `get` sends one page
 * request with the extra `after` (null on the first page).
 */
export async function walkPages<T>(
  get: (after: string | null) => request.Test,
  idOf: (item: T) => string,
): Promise<{ ids: string[]; pages: number; totals: number[] }> {
  const ids: string[] = [];
  const totals: number[] = [];
  let after: string | null = null;
  let pages = 0;

  do {
    const res: request.Response = await get(after).expect(200);
    const body = res.body as PageBody<T>;
    ids.push(...body.items.map(idOf));
    totals.push(body.total);
    pages++;
    if (body.nextCursor !== null) {
      expect(body.nextCursor).toBe(idOf(body.items.at(-1)!));
    }
    after = body.nextCursor;
  } while (after);

  return { ids, pages, totals };
}
