import type { Job } from 'bullmq';

export type QueueJob<T = unknown> = Pick<Job<T>, 'id' | 'name' | 'data'>;

export interface JobHandler<T = unknown, R = unknown> {
  handle(job: QueueJob<T>): Promise<R>;
}
