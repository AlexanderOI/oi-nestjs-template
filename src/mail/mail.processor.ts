import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { QueueJob } from '#/queue/job-handler';
import { MAIL_QUEUE } from '#/mail/mail.constants';
import { MailJobs } from '#/mail/mail.jobs';
import type { MailJobData } from '#/mail/mail.queue';

/** The `mail` queue's worker: delegates to MailJobs. */
@Processor(MAIL_QUEUE)
export class MailProcessor extends WorkerHost {
  constructor(@Inject(MailJobs) private readonly jobs: MailJobs) {
    super();
  }

  process(job: QueueJob<MailJobData>) {
    return this.jobs.handle(job);
  }
}
