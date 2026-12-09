import { Module } from '@nestjs/common';
import { PermissionController } from '#/modules/role/permission.controller';
import { RoleController } from '#/modules/role/role.controller';
import { RoleRepository } from '#/modules/role/role.repository';
import { RoleService } from '#/modules/role/role.service';

@Module({
  controllers: [RoleController, PermissionController],
  providers: [RoleRepository, RoleService],
  exports: [RoleRepository],
})
export class RoleModule {}
