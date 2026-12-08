import { Injectable, Logger, type Type } from '@nestjs/common';
import { type Mailable, Mailer } from '@nestjs/mail';
import { type Job, UnrecoverableError } from 'bullmq';
import type { JobHandler, QueueJob } from '#/platform/queue/job-handler';
import { MailTemplates } from '#/platform/mail/mail-templates';
import type { MailJobData } from '#/platform/mail/mail.queue';

@Injectable()
export class MailJobs implements JobHandler<MailJobData> {
  private readonly logger = new Logger(MailJobs.name);

  constructor(
    private readonly templates: MailTemplates,
    private readonly mailer: Mailer,
  ) {}

  async handle(job: QueueJob<MailJobData>) {
    const { template, to, data } = job.data;
    const mail = this.templates.get(template);
    if (!mail) {
      throw new UnrecoverableError(`Unknown mail template "${template}"`);
    }
    // The job data was typed by MailQueue.send() for this very class.
    const { messageId } = await this.mailer.send(
      mail as Type<Mailable<unknown>>,
      {
        to,
        data,
        // BullMQ owns the retries: one attempt per run, not 3 x 5.
        retry: false,
        // A redelivered job keeps its Message-ID, so providers drop duplicates.
        idempotencyKey: job.id ?? undefined,
      },
    );
    return { messageId };
  }

  // Never log `to` or `data`: the data holds links with live tokens.
  logFailure(
    job: QueueJob<MailJobData> & Pick<Job, 'attemptsMade' | 'opts'>,
    error: Error,
  ) {
    const attempts = job.opts.attempts ?? 1;
    const what = `Mail job ${job.id} (${job.data.template}) failed`;
    // BullMQ has already counted this attempt when it emits 'failed'.
    const final =
      job.attemptsMade >= attempts || error instanceof UnrecoverableError;
    if (final) {
      this.logger.error(
        `${what} for good after ${job.attemptsMade}/${attempts} attempts: ${error.message}`,
        error.stack,
      );
    } else {
      this.logger.warn(
        `${what}, attempt ${job.attemptsMade}/${attempts}: ${error.message}`,
      );
    }
  }
}
