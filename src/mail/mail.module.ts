import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LogMailTransport,
  MailModule as NestMailModule,
  SmtpTransport,
} from '@nestjs/mail';
import type { EnvironmentVariables } from '#/config/env.validation';

@Module({
  imports: [
    NestMailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => {
        const smtpUrl = config.get('SMTP_URL', { infer: true });
        return {
          transport: smtpUrl
            ? new SmtpTransport({ url: smtpUrl })
            : new LogMailTransport(),
          from: config.get('MAIL_FROM', { infer: true }),
        };
      },
    }),
  ],
})
export class MailModule {}
