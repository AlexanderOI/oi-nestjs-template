import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';
import {
  COMPANY_AUDIT_ACTIONS,
  type CompanyAuditAction,
} from '#/modules/audit/audit-actions';
import { PaginationQuery } from '#/platform/pagination/pagination-query.dto';

// Without an offset the same text would mean another instant on each server.
const WITH_TIME_AND_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const DATE_TIME_MESSAGE =
  '$property must be an ISO 8601 date-time with `Z` or an offset';

export class ListAuditLogsQueryDto extends PaginationQuery([], { q: false }) {
  @ApiProperty({ required: false, enum: COMPANY_AUDIT_ACTIONS })
  @IsOptional()
  @IsIn(COMPANY_AUDIT_ACTIONS)
  action?: CompanyAuditAction;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'Who performed the action',
  })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiProperty({
    required: false,
    format: 'date-time',
    description: 'Actions performed at this instant or later',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: DATE_TIME_MESSAGE })
  @Matches(WITH_TIME_AND_OFFSET, { message: DATE_TIME_MESSAGE })
  from?: string;

  @ApiProperty({
    required: false,
    format: 'date-time',
    description:
      'Actions performed before this instant, itself excluded; not earlier than `from`',
  })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: DATE_TIME_MESSAGE })
  @Matches(WITH_TIME_AND_OFFSET, { message: DATE_TIME_MESSAGE })
  to?: string;
}
