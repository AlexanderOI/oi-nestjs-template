import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LogMailTransport,
  MailModule as NestMailModule,
  SmtpTransport,
} from '@nestjs/mail';
import type { EnvironmentVariables } from '#/config/env.validation';
import { MAIL_JOB_OPTIONS, MAIL_QUEUE } from '#/mail/mail.constants';
import { MailJobs } from '#/mail/mail.jobs';
import { MailProcessor } from '#/mail/mail.processor';
import { MailQueue } from '#/mail/mail.queue';
import { MailTemplates } from '#/mail/mail-templates';
import { QueueModule } from '#/queue/queue.module';
import { workerProvider } from '#/queue/worker.provider';

/**
 * The mail transport and the `mail` queue. Features import this module,
 * register their mail classes in MailTemplates and queue them with
 * MailQueue; MailProcessor (when QUEUE_WORKERS is true) sends them.
 */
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
