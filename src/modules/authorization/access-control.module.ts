import { Module } from '@nestjs/common';
import { AuthorizationModule } from '@nestjs/authorization';
import { PermissionPolicy } from '#/modules/authorization/permission.policy';

@Module({
  imports: [AuthorizationModule.forRoot({ policies: [PermissionPolicy] })],
})
export class AccessControlModule {}
