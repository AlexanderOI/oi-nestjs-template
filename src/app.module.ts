import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { validateEnv } from '#/platform/config/env.validation';
import { relations } from '#/database';
import { DatabaseModule } from '#/platform/database/database.module';
import { MailModule } from '#/platform/mail/mail.module';
import { QueueModule } from '#/platform/queue/queue.module';
import { AuditModule } from '#/modules/audit/audit.module';
import { AuthModule } from '#/modules/auth/auth.module';
import { CompanyModule } from '#/modules/company/company.module';
import { InvitationModule } from '#/modules/invitation/invitation.module';
import { MemberModule } from '#/modules/member/member.module';
import { PermissionModule } from '#/modules/permission/permission.module';
import { RoleModule } from '#/modules/role/role.module';
import { AccessControlModule } from '#/modules/authorization/access-control.module';
import { RateLimitModule } from '#/platform/rate-limit/rate-limit.module';
import { HealthModule } from '#/platform/health/health.module';
import { AllExceptionsFilter } from '#/platform/errors/all-exceptions.filter';
import { FileStorageModule } from '#/platform/storage/storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule.forRoot(relations),
    MailModule,
    QueueModule,
    FileStorageModule,
    EventEmitterModule.forRoot(),
    AuditModule,
    AuthModule,
    CompanyModule,
    InvitationModule,
    RoleModule,
    PermissionModule,
    MemberModule,
    AccessControlModule, // after AuthModule: permissions need the user
    RateLimitModule, // after AuthModule, so limits can count per user
    HealthModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
