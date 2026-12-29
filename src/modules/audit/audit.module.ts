import { Module } from '@nestjs/common';
import { AuditLogService } from '#/modules/audit/audit-log.service';
import { AuditController } from '#/modules/audit/audit.controller';
import { AuditListener } from '#/modules/audit/audit.listener';
import { AuditRepository } from '#/modules/audit/audit.repository';
import { AuditService } from '#/modules/audit/audit.service';

@Module({
  controllers: [AuditController],
  providers: [AuditLogService, AuditService, AuditListener, AuditRepository],
  exports: [AuditService],
})
export class AuditModule {}
