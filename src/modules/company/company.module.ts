import { forwardRef, Module } from '@nestjs/common';
import { AuditModule } from '#/modules/audit/audit.module';
import { CompanyController } from '#/modules/company/company.controller';
import { CompanyRepository } from '#/modules/company/company.repository';
import { CompanyService } from '#/modules/company/company.service';
import { InvitationModule } from '#/modules/invitation/invitation.module';
import { RoleModule } from '#/modules/role/role.module';
import { UserModule } from '#/modules/user/user.module';

@Module({
  imports: [
    AuditModule,
    RoleModule,
    UserModule,
    forwardRef(() => InvitationModule),
  ],
  controllers: [CompanyController],
  providers: [CompanyRepository, CompanyService],
  exports: [CompanyService, CompanyRepository],
})
export class CompanyModule {}
