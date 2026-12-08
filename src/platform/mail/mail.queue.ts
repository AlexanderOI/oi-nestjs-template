import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, type Type } from '@nestjs/common';
import type { Mailable } from '@nestjs/mail';
import { Queue } from 'bullmq';
import { MAIL_QUEUE } from '#/platform/mail/mail.constants';
import { MailTemplates } from '#/platform/mail/mail-templates';
import { addJob, ENQUEUE_TIMEOUT_MS } from '#/platform/queue/enqueue';

export interface MailJobData<T = unknown> {
  template: string;
  to: string;
  data: T;
}

export interface MailJobOptions {
  // An id still kept in Redis adds nothing: the email isn't sent twice. No ':'.
  jobId?: string;
}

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
