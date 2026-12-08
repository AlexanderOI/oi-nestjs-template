import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LogMailTransport,
  MailModule as NestMailModule,
  SmtpTransport,
} from '@nestjs/mail';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { MAIL_JOB_OPTIONS, MAIL_QUEUE } from '#/platform/mail/mail.constants';
import { MailJobs } from '#/platform/mail/mail.jobs';
import { MailProcessor } from '#/platform/mail/mail.processor';
import { MailQueue } from '#/platform/mail/mail.queue';
import { MailTemplates } from '#/platform/mail/mail-templates';
import { QueueModule } from '#/platform/queue/queue.module';
import { workerProvider } from '#/platform/queue/worker.provider';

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
    QueueModule, // ENQUEUE_TIMEOUT_MS
    BullModule.registerQueue({
      name: MAIL_QUEUE,
      defaultJobOptions: MAIL_JOB_OPTIONS,
    }),
  ],
  providers: [
    MailTemplates,
    MailQueue,
    MailJobs,
    workerProvider(MailProcessor),
  ],
  exports: [MailTemplates, MailQueue],
})
export class MailModule {}
