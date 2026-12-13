import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { Job } from 'bullmq';
import type { QueueJob } from '#/platform/queue/utils/job-handler';
import { MAIL_QUEUE } from '#/platform/mail/mail.constants';
import { MailJobs } from '#/platform/mail/mail.jobs';
import type { MailJobData } from '#/platform/mail/mail.queue';

@Processor(MAIL_QUEUE)
export class MailProcessor extends WorkerHost {
  constructor(@Inject(MailJobs) private readonly jobs: MailJobs) {
    super();
  }

  process(job: QueueJob<MailJobData>) {
    return this.jobs.handle(job);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<MailJobData> | undefined, error: Error) {
    if (job) this.jobs.logFailure(job, error);
  }
}
