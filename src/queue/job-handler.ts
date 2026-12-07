import type { Job } from 'bullmq';

/** The part of a BullMQ job a handler may rely on (the test fake has it too). */
export type QueueJob<T = unknown> = Pick<Job<T>, 'id' | 'name' | 'data'>;

/**
 * A queue's job logic, as a plain provider: the `@Processor` class only
 * delegates to it, and the fake queue in the e2e tests calls it directly.
 */
export interface JobHandler<T = unknown, R = unknown> {
  handle(job: QueueJob<T>): Promise<R>;
}
