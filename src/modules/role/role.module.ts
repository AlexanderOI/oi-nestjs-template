import { Module } from '@nestjs/common';
import { RoleController } from '#/modules/role/role.controller';
import { RoleRepository } from '#/modules/role/role.repository';
import { RoleService } from '#/modules/role/role.service';

@Module({
  controllers: [RoleController],
  providers: [RoleRepository, RoleService],
  exports: [RoleRepository],
})
export class RoleModule {}
