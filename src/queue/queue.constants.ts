import type { DefaultJobOptions } from 'bullmq';

const HOUR = 3600; // removeOnComplete/removeOnFail ages are in seconds

/**
 * Options every job gets unless it passes its own: retries for work that
 * calls out (mail, webhooks), and a bounded history so Redis doesn't grow
 * with every job.
 */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  // 1 s, 2 s, 4 s, 8 s between the attempts.
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: { age: 24 * HOUR, count: 1000 },
  removeOnFail: { age: 7 * 24 * HOUR, count: 5000 },
} as const satisfies DefaultJobOptions;
