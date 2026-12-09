import { Module } from '@nestjs/common';
import { AuthModule } from '#/modules/auth/auth.module';
import { CompanyModule } from '#/modules/company/company.module';
import { MemberController } from '#/modules/member/member.controller';
import { MemberRepository } from '#/modules/member/member.repository';
import { MemberService } from '#/modules/member/member.service';
import { RoleModule } from '#/modules/role/role.module';

@Module({
  imports: [AuthModule, CompanyModule, RoleModule],
  controllers: [MemberController],
  providers: [MemberRepository, MemberService],
})
export class MemberModule {}
