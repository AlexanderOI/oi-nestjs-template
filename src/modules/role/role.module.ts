import { Module } from '@nestjs/common';
import { AuditModule } from '#/modules/audit/audit.module';
import { RoleController } from '#/modules/role/role.controller';
import { RoleRepository } from '#/modules/role/role.repository';
import { RoleService } from '#/modules/role/role.service';

@Module({
  imports: [AuditModule],
  controllers: [RoleController],
  providers: [RoleRepository, RoleService],
  exports: [RoleRepository],
})
export class RoleModule {}
