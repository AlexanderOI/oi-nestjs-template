import type { Job } from 'bullmq';
import type { MailJobs } from '#/platform/mail/mail.jobs';
import { MailProcessor } from '#/platform/mail/mail.processor';
import type { MailJobData } from '#/platform/mail/mail.queue';

describe('MailProcessor', () => {
  it('logs every failed attempt through MailJobs', () => {
    const logFailure = vi.fn();
    const processor = new MailProcessor({ logFailure } as unknown as MailJobs);
    const job = { id: '1', attemptsMade: 1 } as Job<MailJobData>;
    const error = new Error('SMTP down');

    processor.onFailed(job, error);
    processor.onFailed(undefined, error);

    expect(logFailure).toHaveBeenCalledExactlyOnceWith(job, error);
  });
});
