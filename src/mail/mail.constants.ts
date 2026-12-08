import type { DefaultJobOptions } from 'bullmq';
import { DEFAULT_JOB_OPTIONS } from '#/queue/queue.constants';

/** The queue every email goes through (see MailQueue and MailJobs). */
export const MAIL_QUEUE = 'mail';

const HOUR = 3600;

/**
 * Rides out an SMTP outage of about an hour: retries after 30 s, 1, 2, 4, 8,
 * 16 and 32 min (63.5 min in total). Failed jobs are kept 24 h, not 7 days:
 * their data holds verification and reset links with live tokens, and the
 * longest-lived one (verify-email) expires in 24 h.
 */
export const MAIL_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 8,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnFail: { age: 24 * HOUR, count: 5000 },
} as const satisfies DefaultJobOptions;
