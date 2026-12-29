import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AuditLogService } from '#/modules/audit/audit-log.service';
import {
  AuditActionResponseDto,
  AuditLogPageResponseDto,
} from '#/modules/audit/dto/audit-log-response.dto';
import { ListAuditLogsQueryDto } from '#/modules/audit/dto/list-audit-logs-query.dto';
import type { AuthUser } from '#/modules/authorization/auth-user';
import { companyRequired } from '#/modules/authorization/company-header';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import {
  forbidden,
  NO_COMPANY,
} from '#/modules/authorization/utils/error-descriptions';
import { ApiErrorResponse } from '#/platform/openapi/api-error-response';
import { GLOBAL_LIMIT, NO_TOKEN } from '#/platform/openapi/error-descriptions';

@ApiTags('audit-logs')
@ApiBearerAuth()
@ApiErrorResponse(401, NO_TOKEN)
@ApiErrorResponse(429, GLOBAL_LIMIT)
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditLogService: AuditLogService) {}

  @ApiOperation({
    summary: "The company's audit log",
    description:
      "Who did what in the company, with the data before and after, the newest first unless `sort=createdAt`. Filter by `action`, `userId` and a period: `from` included, `to` excluded. Pass `nextCursor` (a record id) as `after`, with the same `sort` and filters, for the next page, or `page` to jump to a page; `total` counts the records matching the filters. Actions on one's own account are not part of any company.",
  })
  @ApiOkResponse({ type: AuditLogPageResponseDto })
  @ApiErrorResponse(
    400,
    `Invalid \`limit\`, \`after\`, \`page\`, \`sort\` or filter, \`from\` later than \`to\`, both \`page\` and \`after\` (\`code: pagination_conflict\`), an \`after\` that is not a record of the company (\`code: invalid_cursor\`), or ${NO_COMPANY}`,
  )
  @ApiErrorResponse(403, forbidden('audit.view'))
  @RequirePermission('audit.view')
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListAuditLogsQueryDto,
  ): Promise<AuditLogPageResponseDto> {
    if (user.companyId === null) throw companyRequired();

    return this.auditLogService.page(user.companyId, query);
  }

  @ApiOperation({
    summary: 'The actions a company can see in its audit log',
    description: 'With their descriptions, to build the `action` filter.',
  })
  @ApiOkResponse({ type: [AuditActionResponseDto] })
  @ApiErrorResponse(400, NO_COMPANY)
  @ApiErrorResponse(403, forbidden('audit.view'))
  @RequirePermission('audit.view')
  @Get('actions')
  actions(): AuditActionResponseDto[] {
    return this.auditLogService.actions();
  }
}
