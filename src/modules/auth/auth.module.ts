import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuditModule } from '#/modules/audit/audit.module';
import { AuthController } from '#/modules/auth/auth.controller';
import { AuthService } from '#/modules/auth/auth.service';
import { DrizzleEmailTokenStore } from '#/modules/auth/stores/drizzle-email-token.store';
import { DrizzleRefreshTokenStore } from '#/modules/auth/stores/drizzle-refresh-token.store';
import { UserEmailVerificationHandler } from '#/modules/auth/handlers/email-verification.handler';
import { JwtAuth } from '#/modules/auth/jwt-auth.provider';
import { ChangeEmailMail } from '#/modules/auth/mails/change-email.mail';
import { EmailChangedMail } from '#/modules/auth/mails/email-changed.mail';
import { ResetPasswordMail } from '#/modules/auth/mails/reset-password.mail';
import { VerifyEmailMail } from '#/modules/auth/mails/verify-email.mail';
import { NoSessionStore } from '#/modules/auth/stores/no-session.store';
import { UserPasswordResetHandler } from '#/modules/auth/handlers/password-reset.handler';
import { REFRESH_TOKEN_TTL_DAYS } from '#/modules/auth/utils/refresh-cookie';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { MailModule } from '#/platform/mail/mail.module';
import { CompanyModule } from '#/modules/company/company.module';
import { InvitationModule } from '#/modules/invitation/invitation.module';
import { RoleModule } from '#/modules/role/role.module';
import { UserModule } from '#/modules/user/user.module';

@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => {
        const appUrl = config.get('APP_URL', { infer: true }).replace(/\/$/, '');

        return {
          accessToken: {
            key: config.get('JWT_SECRET', { infer: true }),
            ttl: '15m',
          },
          refreshToken: {
            ttl: `${REFRESH_TOKEN_TTL_DAYS}d`,
            absoluteTtl: '90d',
          },
          emailVerification: { url: `${appUrl}/verify-email` },
          passwordReset: { url: `${appUrl}/reset-password` },
        };
      },
    }),
    AuditModule,
    MailModule,
    UserModule,
    RoleModule,
    CompanyModule,
    InvitationModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtAuth,
    DrizzleRefreshTokenStore,
    DrizzleEmailTokenStore,
    NoSessionStore,
    UserEmailVerificationHandler,
    UserPasswordResetHandler,
    VerifyEmailMail,
    ResetPasswordMail,
    ChangeEmailMail,
    EmailChangedMail,
  ],
  exports: [AuthService],
})
export class AuthModule {}
