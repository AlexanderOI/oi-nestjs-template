import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, type Type } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import { Queue } from 'bullmq';
import { MAIL_QUEUE } from '#/mail/mail.constants';
import { MailTemplates } from '#/mail/mail-templates';
import { addJob, ENQUEUE_TIMEOUT_MS } from '#/queue/enqueue';

/** A mail job's data: plain JSON, the mail class is found by `template`. */
export interface MailJobData<T = unknown> {
  template: string;
  to: string;
  data: T;
}

export interface MailJobOptions {
  /**
   * A fixed id: adding a job whose id is still in the queue (waiting, or
   * kept after it ran, see DEFAULT_JOB_OPTIONS) adds nothing, so the same
   * email is not sent twice. BullMQ refuses ids with ':'.
   */
  jobId?: string;
}

/**
 * The producer: queues an email instead of sending it during the request.
 * MailJobs sends it from a worker, with BullMQ's retries. send() rejects
 * when Redis does not take the job within ENQUEUE_TIMEOUT_MS (see addJob()).
 */
@Injectable()
export class MailQueue {
  constructor(
    @InjectQueue(MAIL_QUEUE) private readonly queue: Queue<MailJobData>,
    private readonly templates: MailTemplates,
    @Inject(ENQUEUE_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async send<M extends Mailable<never>>(
    mail: Type<M>,
    { to, data }: { to: string; data: Parameters<M['render']>[0] },
    { jobId }: MailJobOptions = {},
  ) {
    const template = this.templates.keyOf(mail);
    if (!template) {
      throw new Error(`${mail.name} is not a registered mail template`);
    }
    if (jobId?.includes(':')) {
      throw new Error(`A mail job id cannot contain ':' (got "${jobId}")`);
    }
    return addJob(
      this.queue,
      template,
      { template, to, data },
      jobId === undefined ? {} : { jobId },
      this.timeoutMs,
    );
  }
}
