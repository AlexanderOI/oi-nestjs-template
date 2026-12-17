import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_SORT,
  type SearchedQuery,
  type SortParam,
} from '#/platform/pagination/pagination-query.dto';

export type SortDirection = 'asc' | 'desc';

export interface SortOrder<F extends string> {
  field: F;
  direction: SortDirection;
}

export interface PageWindow<F extends string = 'createdAt'> {
  limit: number;
  after?: string;
  offset: number;
  sort: SortOrder<F>;
  q?: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

export class InvalidCursorError extends Error {}

export function pageWindow<F extends string = 'createdAt'>({
  limit,
  after,
  page,
  sort,
  q,
}: SearchedQuery<F | 'createdAt'>): PageWindow<F | 'createdAt'> {
  if (after !== undefined && page !== undefined) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Send either `page` or `after`, not both',
      code: 'pagination_conflict',
    });
  }

  return {
    limit,
    after: after?.toLowerCase(),
    offset: page === undefined ? 0 : (page - 1) * limit,
    sort: sortOrder(sort ?? DEFAULT_SORT),
    q: q || undefined,
  };
}

function sortOrder<F extends string>(sort: SortParam<F>): SortOrder<F> {
  return sort.startsWith('-')
    ? { field: sort.slice(1) as F, direction: 'desc' }
    : { field: sort as F, direction: 'asc' };
}

export function toPage<T>(
  rows: T[],
  { limit }: Pick<PageWindow<string>, 'limit'>,
  total: number,
  cursorOf: (row: T) => string,
): Page<T> {
  return {
    items: rows.slice(0, limit),
    nextCursor: rows.length > limit ? cursorOf(rows[limit - 1]) : null,
    total,
  };
}

// Repositories throw InvalidCursorError when `after` is not in the list (of
// the company, for a company-scoped one); services map it with this.
export function mapInvalidCursor(error: unknown): never {
  if (error instanceof InvalidCursorError) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: '`after` is not an item of this list',
      code: 'invalid_cursor',
    });
  }

  throw error;
}
