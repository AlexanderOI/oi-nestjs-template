import type { DefaultJobOptions } from 'bullmq';

export const ENQUEUE_TIMEOUT_MS = Symbol('ENQUEUE_TIMEOUT_MS');
export const DEFAULT_ENQUEUE_TIMEOUT_MS = 3000;

// BullMQ's removeOnComplete/removeOnFail ages are in seconds.
export const HOUR_IN_SECONDS = 3600;

export const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnComplete: { age: 24 * HOUR_IN_SECONDS, count: 1000 },
  removeOnFail: { age: 7 * 24 * HOUR_IN_SECONDS, count: 5000 },
} as const satisfies DefaultJobOptions;
