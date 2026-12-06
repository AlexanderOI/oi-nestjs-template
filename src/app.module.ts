import { Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_PIPE } from '@nestjs/core';
import { AppController } from '#/app.controller';
import { AppService } from '#/app.service';
import { validateEnv } from '#/config/env.validation';
import { DatabaseModule } from '#/database/database.module';
import { MailModule } from '#/mail/mail.module';
import { AuthModule } from '#/auth/auth.module';
import { AccessControlModule } from '#/authorization/access-control.module';
import { RateLimitModule } from '#/rate-limit/rate-limit.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule,
    MailModule,
    AuthModule,
    AccessControlModule, // after AuthModule: permissions need the user
    RateLimitModule, // after AuthModule, so limits can count per user
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true, transform: true }),
    },
  ],
})
export class AppModule {}
