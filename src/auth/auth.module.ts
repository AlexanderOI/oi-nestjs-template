import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthController } from '#/auth/auth.controller';
import { AuthService } from '#/auth/auth.service';
import { DrizzleEmailTokenStore } from '#/auth/stores/drizzle-email-token.store';
import { DrizzleRefreshTokenStore } from '#/auth/stores/drizzle-refresh-token.store';
import { UserEmailVerificationHandler } from '#/auth/handlers/email-verification.handler';
import { JwtAuth } from '#/auth/jwt-auth.provider';
import { ResetPasswordMail } from '#/auth/mails/reset-password.mail';
import { VerifyEmailMail } from '#/auth/mails/verify-email.mail';
import { NoSessionStore } from '#/auth/stores/no-session.store';
import { UserPasswordResetHandler } from '#/auth/handlers/password-reset.handler';
import type { EnvironmentVariables } from '#/config/env.validation';
import { MailModule } from '#/mail/mail.module';
import { RoleModule } from '#/role/role.module';
import { UserModule } from '#/user/user.module';

@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => {
        const appUrl = config
          .get('APP_URL', { infer: true })
          .replace(/\/$/, '');
        return {
          accessToken: {
            key: config.get('JWT_SECRET', { infer: true }),
            ttl: '15m',
          },
          refreshToken: { ttl: '30d', absoluteTtl: '90d' },
          emailVerification: { url: `${appUrl}/verify-email` },
          passwordReset: { url: `${appUrl}/reset-password` },
        };
      },
    }),
    MailModule,
    UserModule,
    RoleModule,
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
  ],
})
export class AuthModule {}
