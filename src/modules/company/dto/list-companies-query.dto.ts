import { PaginationQuery } from '#/platform/pagination/pagination-query.dto';

export const COMPANY_SORTS = ['createdAt', 'name'] as const;
export type CompanySort = (typeof COMPANY_SORTS)[number];

export class ListCompaniesQueryDto extends PaginationQuery(COMPANY_SORTS, {
  q: 'Part of the name, ignoring case',
}) {}
