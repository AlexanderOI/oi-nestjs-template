import { BadRequestException } from '@nestjs/common';
import {
  InvalidCursorError,
  mapInvalidCursor,
  pageWindow,
  toPage,
} from '#/platform/pagination/pagination';

// frontend-readiness S4 (T5): every list is newest first by default, with an
// optional `sort` and `q` the service hands to its repository.
describe('pageWindow', () => {
  it('orders by createdAt descending when no sort is sent', () => {
    expect(pageWindow({ limit: 20 })).toEqual({
      limit: 20,
      after: undefined,
      offset: 0,
      sort: { field: 'createdAt', direction: 'desc' },
      q: undefined,
    });
  });

  it.each([
    ['name', { field: 'name', direction: 'asc' }],
    ['-name', { field: 'name', direction: 'desc' }],
    ['createdAt', { field: 'createdAt', direction: 'asc' }],
    ['-createdAt', { field: 'createdAt', direction: 'desc' }],
  ] as const)('reads sort=%s', (sort, expected) => {
    expect(pageWindow<'name'>({ limit: 5, sort }).sort).toEqual(expected);
  });

  it('passes q through, and leaves an empty one out', () => {
    expect(pageWindow({ limit: 5, q: 'acme' }).q).toBe('acme');
    expect(pageWindow({ limit: 5, q: '' }).q).toBeUndefined();
  });

  it('keeps the cursor and the page as before', () => {
    expect(
      pageWindow({ limit: 10, after: 'AAAAAAAA-0000-4000-8000-000000000000' }),
    ).toMatchObject({
      after: 'aaaaaaaa-0000-4000-8000-000000000000',
      offset: 0,
    });
    expect(pageWindow({ limit: 10, page: 3, sort: '-createdAt' })).toMatchObject({
      offset: 20,
      sort: { field: 'createdAt', direction: 'desc' },
    });
  });

  it('refuses page together with after (pagination_conflict)', () => {
    const conflict = () =>
      pageWindow({
        limit: 10,
        page: 2,
        after: '00000000-0000-4000-8000-000000000000',
      });

    expect(conflict).toThrow(BadRequestException);
    try {
      conflict();
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Send either `page` or `after`, not both',
        code: 'pagination_conflict',
      });
    }
  });
});

describe('toPage', () => {
  it('cuts the extra row and points nextCursor at the last item kept', () => {
    const window = pageWindow({ limit: 2 });

    expect(toPage([{ id: 'a' }, { id: 'b' }, { id: 'c' }], window, 7, (row) => row.id)).toEqual({
      items: [{ id: 'a' }, { id: 'b' }],
      nextCursor: 'b',
      total: 7,
    });
    expect(toPage([{ id: 'a' }], window, 1, (row) => row.id)).toEqual({
      items: [{ id: 'a' }],
      nextCursor: null,
      total: 1,
    });
  });
});

describe('mapInvalidCursor', () => {
  it('answers 400 invalid_cursor for a cursor that is not in the list', () => {
    try {
      mapInvalidCursor(new InvalidCursorError());
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: '`after` is not an item of this list',
        code: 'invalid_cursor',
      });
    }
  });

  it('rethrows any other error untouched', () => {
    const other = new Error('database down');

    expect(() => mapInvalidCursor(other)).toThrow(other);
  });
});
