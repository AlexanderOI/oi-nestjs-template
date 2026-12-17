import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import {
  MEMBER_STATUSES,
  type MemberStatus,
} from '#/modules/member/member.repository';
import { PaginationQuery } from '#/platform/pagination/pagination-query.dto';

export const MEMBER_SORTS = ['createdAt', 'name', 'email'] as const;
export type MemberSort = (typeof MEMBER_SORTS)[number];

export class ListMembersQueryDto extends PaginationQuery(MEMBER_SORTS, {
  q: 'Part of the name, email or username, ignoring case',
}) {
  @ApiProperty({ required: false, enum: MEMBER_STATUSES })
  @IsOptional()
  @IsIn(MEMBER_STATUSES)
  status?: MemberStatus;
}
