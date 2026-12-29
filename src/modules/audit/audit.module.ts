import { Module } from '@nestjs/common';
import { AuditListener } from '#/modules/audit/audit.listener';
import { AuditRepository } from '#/modules/audit/audit.repository';
import { AuditService } from '#/modules/audit/audit.service';

@Module({
  providers: [AuditService, AuditListener, AuditRepository],
  exports: [AuditService],
})
export class AuditModule {}
