import { Module } from '@nestjs/common';
import { CompanyController } from '#/modules/company/company.controller';
import { CompanyRepository } from '#/modules/company/company.repository';
import { CompanyService } from '#/modules/company/company.service';
import { InvitationController } from '#/modules/company/invitation.controller';
import { InvitationRepository } from '#/modules/company/invitation.repository';
import { InvitationService } from '#/modules/company/invitation.service';
import { InvitationMail } from '#/modules/company/mails/invitation.mail';
import { MyCompaniesController } from '#/modules/company/my-companies.controller';
import { RoleModule } from '#/modules/role/role.module';
import { UserModule } from '#/modules/user/user.module';
import { MailModule } from '#/platform/mail/mail.module';

@Module({
  imports: [MailModule, RoleModule, UserModule],
  controllers: [CompanyController, MyCompaniesController, InvitationController],
  providers: [
    CompanyRepository,
    CompanyService,
    InvitationRepository,
    InvitationService,
    InvitationMail,
  ],
  exports: [CompanyService, InvitationService],
})
export class CompanyModule {}
