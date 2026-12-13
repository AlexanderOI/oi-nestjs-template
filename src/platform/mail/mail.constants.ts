import type { DefaultJobOptions } from 'bullmq';
import {
  DEFAULT_JOB_OPTIONS,
  HOUR_IN_SECONDS,
} from '#/platform/queue/queue.constants';

export const MAIL_QUEUE = 'mail';

// Retries after 30 s, 1, 2, 4, 8, 16, 32 min: 63.5 min, an SMTP outage of ~1 h.
// Failed jobs kept 24 h, not 7 days: they hold live tokens (verify-email: 24 h).
export const MAIL_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 8,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnFail: { age: 24 * HOUR_IN_SECONDS, count: 5000 },
} as const satisfies DefaultJobOptions;
