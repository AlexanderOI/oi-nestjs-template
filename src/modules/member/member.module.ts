import { Module } from '@nestjs/common';
import { AuditModule } from '#/modules/audit/audit.module';
import { AuthModule } from '#/modules/auth/auth.module';
import { InvitationModule } from '#/modules/invitation/invitation.module';
import { MemberController } from '#/modules/member/member.controller';
import { MemberRepository } from '#/modules/member/member.repository';
import { MemberService } from '#/modules/member/member.service';
import { RoleModule } from '#/modules/role/role.module';

@Module({
  imports: [AuditModule, AuthModule, InvitationModule, RoleModule],
  controllers: [MemberController],
  providers: [MemberRepository, MemberService],
})
export class MemberModule {}
