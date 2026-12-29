import type { Type as Class } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export type SortParam<F extends string> = F | `-${F}`;

export const DEFAULT_SORT = '-createdAt';

export interface SortedQuery<F extends string> {
  limit: number;
  after?: string;
  page?: number;
  sort?: SortParam<F>;
}

export interface SearchedQuery<F extends string> extends SortedQuery<F> {
  q?: string;
}

export interface PaginationQueryOptions {
  q?: string | false;
}

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/**
 * The query of a paginated list: `limit`, `after`, `page`, `sort` among
 * `fields` (createdAt always) and, unless `q: false`, a `q` search described
 * by the `q` text.
 */
export function PaginationQuery<F extends string>(
  fields: readonly F[],
  options: { q: false },
): Class<SortedQuery<F | 'createdAt'>>;
export function PaginationQuery<F extends string>(
  fields: readonly F[],
  options?: { q?: string },
): Class<SearchedQuery<F | 'createdAt'>>;
export function PaginationQuery<F extends string>(
  fields: readonly F[],
  { q = 'Part of the text to search for, ignoring case' }: PaginationQueryOptions = {},
): Class<SortedQuery<F | 'createdAt'>> {
  const sortable = [...new Set(['createdAt', ...fields])];
  const sorts = sortable.flatMap((field) => [field, `-${field}`]);

  class SortedPaginationQuery {
    @ApiProperty({ required: false, minimum: 1, maximum: 100, default: 20 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    limit: number = 20;

    @ApiProperty({
      required: false,
      format: 'uuid',
      description: 'The `nextCursor` of the previous page, with the same `sort`, search and filters; not with `page`',
    })
    @IsOptional()
    @IsUUID()
    after?: string;

    @ApiProperty({
      required: false,
      minimum: 1,
      description: 'Jumps to this page (1-based); not with `after`',
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number;

    @ApiProperty({
      required: false,
      enum: sorts,
      default: DEFAULT_SORT,
      description: 'The field to order by, ascending; with a leading `-`, descending. Ties go by id',
    })
    @IsOptional()
    @IsIn(sorts)
    sort?: SortParam<F | 'createdAt'>;
  }

  if (q === false) return SortedPaginationQuery;

  class SearchedPaginationQuery extends SortedPaginationQuery {
    @ApiProperty({ required: false, maxLength: 100, description: q })
    @Transform(trim)
    @IsOptional()
    @IsString()
    @MaxLength(100)
    q?: string;
  }

  return SearchedPaginationQuery;
}

export class PaginationQueryDto extends PaginationQuery([]) {}
