import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { validateEnv } from '#/config/env.validation';
import { DatabaseModule } from '#/database/database.module';
import { MailModule } from '#/mail/mail.module';
import { QueueModule } from '#/queue/queue.module';
import { AuthModule } from '#/auth/auth.module';
import { AccessControlModule } from '#/authorization/access-control.module';
import { RateLimitModule } from '#/rate-limit/rate-limit.module';
import { HealthModule } from '#/health/health.module';
import { AllExceptionsFilter } from '#/errors/all-exceptions.filter';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule,
    MailModule,
    QueueModule,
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
    // One error body for every error: see AllExceptionsFilter.
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
