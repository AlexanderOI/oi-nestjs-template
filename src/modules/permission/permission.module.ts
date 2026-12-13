import { Module } from '@nestjs/common';
import { PermissionController } from '#/modules/permission/permission.controller';

@Module({
  controllers: [PermissionController],
})
export class PermissionModule {}
