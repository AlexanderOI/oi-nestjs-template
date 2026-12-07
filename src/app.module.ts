import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_PIPE } from '@nestjs/core';
import { validateEnv } from '#/config/env.validation';
import { DatabaseModule } from '#/database/database.module';
import { MailModule } from '#/mail/mail.module';
import { AuthModule } from '#/auth/auth.module';
import { AccessControlModule } from '#/authorization/access-control.module';
import { RateLimitModule } from '#/rate-limit/rate-limit.module';
import { HealthModule } from '#/health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule,
    MailModule,
    AuthModule,
    AccessControlModule, // after AuthModule: permissions need the user
    RateLimitModule, // after AuthModule, so limits can count per user
    HealthModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true, transform: true }),
    },
  ],
})
export class AppModule {}
