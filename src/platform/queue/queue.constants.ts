import type { DefaultJobOptions } from 'bullmq';

// BullMQ's removeOnComplete/removeOnFail ages are in seconds.
export const HOUR = 3600;

export const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: { age: 24 * HOUR, count: 1000 },
  removeOnFail: { age: 7 * 24 * HOUR, count: 5000 },
} as const satisfies DefaultJobOptions;
