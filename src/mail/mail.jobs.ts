import { Injectable, type Type } from '@nestjs/common';
import { type Mailable, Mailer } from '@nestjs/mail';
import { UnrecoverableError } from 'bullmq';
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
}
