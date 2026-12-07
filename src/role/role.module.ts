import { Module } from '@nestjs/common';
import { RoleRepository } from '#/role/role.repository';

@Module({
  providers: [RoleRepository],
  exports: [RoleRepository],
})
export class RoleModule {}
