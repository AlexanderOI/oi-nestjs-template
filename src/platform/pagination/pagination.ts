import { BadRequestException } from '@nestjs/common';
import type { PaginationQueryDto } from '#/platform/pagination/pagination-query.dto';

export interface PageWindow {
  limit: number;
  after?: string;
  offset: number;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}

export function pageWindow({
  limit,
  after,
  page,
}: PaginationQueryDto): PageWindow {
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
  };
}

export function toPage<T>(
  rows: T[],
  { limit }: PageWindow,
  total: number,
  cursorOf: (row: T) => string,
): Page<T> {
  return {
    items: rows.slice(0, limit),
    nextCursor: rows.length > limit ? cursorOf(rows[limit - 1]) : null,
    total,
  };
}
