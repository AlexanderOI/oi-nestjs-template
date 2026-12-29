import { forwardRef, Module } from '@nestjs/common';
import { AuditModule } from '#/modules/audit/audit.module';
import { CompanyModule } from '#/modules/company/company.module';
import { InvitationController } from '#/modules/invitation/invitation.controller';
import { InvitationRepository } from '#/modules/invitation/invitation.repository';
import { InvitationService } from '#/modules/invitation/invitation.service';
import { InvitationMail } from '#/modules/invitation/mails/invitation.mail';
import { RoleModule } from '#/modules/role/role.module';
import { UserModule } from '#/modules/user/user.module';
import { MailModule } from '#/platform/mail/mail.module';

// forwardRef: invitations add memberships through CompanyRepository, and
// CompanyService invites the Admin of a company the platform admin creates.
@Module({
  imports: [
    AuditModule,
    MailModule,
    RoleModule,
    UserModule,
    forwardRef(() => CompanyModule),
  ],
  controllers: [InvitationController],
  providers: [InvitationRepository, InvitationService, InvitationMail],
  exports: [InvitationService],
})
export class InvitationModule {}
