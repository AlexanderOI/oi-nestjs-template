import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  MEMBER_STATUSES,
  type MemberStatus,
} from '#/modules/member/member.repository';
import { PaginationQueryDto } from '#/platform/pagination/pagination-query.dto';

export class ListMembersQueryDto extends PaginationQueryDto {
  @ApiProperty({
    required: false,
    maxLength: 100,
    description: 'Part of the name, email or username, ignoring case',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiProperty({ required: false, enum: MEMBER_STATUSES })
  @IsOptional()
  @IsIn(MEMBER_STATUSES)
  status?: MemberStatus;
}
