import { Injectable, Logger, type Type } from '@nestjs/common';
import { type Mailable, Mailer } from '@nestjs/mail';
import { type Job, UnrecoverableError } from 'bullmq';
import type { JobHandler, QueueJob } from '#/queue/job-handler';
import { MailTemplates } from '#/mail/mail-templates';
import type { MailJobData } from '#/mail/mail.queue';

/**
 * Sends a queued email. An unknown template fails the job for good
 * (UnrecoverableError: retrying cannot fix it); a transport error is
 * rethrown so BullMQ retries the job with its backoff.
 */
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

  /**
   * Called after BullMQ counted the attempt. Logs neither `to` nor `data`:
   * the data holds links with live tokens.
   */
  logFailure(
    job: QueueJob<MailJobData> & Pick<Job, 'attemptsMade' | 'opts'>,
    error: Error,
  ) {
    const attempts = job.opts.attempts ?? 1;
    const what = `Mail job ${job.id} (${job.data.template}) failed`;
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
