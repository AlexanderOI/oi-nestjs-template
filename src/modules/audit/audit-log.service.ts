import { BadRequestException, Injectable } from '@nestjs/common';
import {
  AUDIT_DESCRIPTIONS,
  COMPANY_AUDIT_ACTIONS,
} from '#/modules/audit/audit-actions';
import { AuditRepository } from '#/modules/audit/audit.repository';
import type {
  AuditActionResponseDto,
  AuditLogPageResponseDto,
} from '#/modules/audit/dto/audit-log-response.dto';
import type { ListAuditLogsQueryDto } from '#/modules/audit/dto/list-audit-logs-query.dto';
import { mapInvalidCursor, pageWindow } from '#/platform/pagination/pagination';

@Injectable()
export class AuditLogService {
  constructor(private readonly auditRepository: AuditRepository) {}

  async page(
    companyId: string,
    query: ListAuditLogsQueryDto,
  ): Promise<AuditLogPageResponseDto> {
    const window = pageWindow<'createdAt'>(query);
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from && to && from > to) {
      throw new BadRequestException('`from` must not be later than `to`');
    }

    const filter = { action: query.action, userId: query.userId, from, to };

    return this.auditRepository
      .page(companyId, window, filter)
      .catch(mapInvalidCursor);
  }

  actions(): AuditActionResponseDto[] {
    return COMPANY_AUDIT_ACTIONS.map((action) => ({
      action,
      description: AUDIT_DESCRIPTIONS[action],
    }));
  }
}
