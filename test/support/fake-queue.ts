import type { JobsOptions } from 'bullmq';
import type { JobHandler } from '#/queue/job-handler';

export interface FakeJob<T = unknown> {
  id: string;
  name: string;
  data: T;
  opts: JobsOptions;
  status: 'waiting' | 'completed' | 'failed';
  returnvalue?: unknown;
  failedReason?: string;
}

/**
 * An in-memory stand-in for a BullMQ `Queue`: `add()` records the job and
 * runs the queue's job handler at once, so e2e tests need no Redis and see
 * the job's effects (an email in `mailbox`) when the request returns.
 *
 * Like BullMQ, a failing job never throws to the producer: it is kept with
 * `status: 'failed'`. A `jobId` already in the queue adds nothing, and one
 * with ':' is rejected. It runs each job once: retries are BullMQ's, not the
 * fake's.
 */
export class FakeQueue<T = unknown> {
  readonly jobs: FakeJob<T>[] = [];
  private nextId = 1;

  constructor(
    readonly name: string,
    public handler?: JobHandler<T>,
  ) {}

  async add(
    name: string,
    data: T,
    opts: JobsOptions = {},
  ): Promise<FakeJob<T>> {
    if (opts.jobId?.includes(':')) {
      throw new Error('Custom Id cannot contain :');
    }
    const existing = this.jobs.find(
      (job) => opts.jobId !== undefined && job.id === opts.jobId,
    );
    if (existing) return existing;

    const job: FakeJob<T> = {
      id: opts.jobId ?? String(this.nextId++),
      name,
      data,
      opts,
      status: 'waiting',
    };
    this.jobs.push(job);
    if (!this.handler) return job;

    try {
      job.returnvalue = await this.handler.handle(job);
      job.status = 'completed';
    } catch (error) {
      job.status = 'failed';
      job.failedReason = error instanceof Error ? error.message : String(error);
    }
    return job;
  }

  async addBulk(
    jobs: { name: string; data: T; opts?: JobsOptions }[],
  ): Promise<FakeJob<T>[]> {
    const added: FakeJob<T>[] = [];
    for (const { name, data, opts } of jobs) {
      added.push(await this.add(name, data, opts));
    }
    return added;
  }

  completed(): FakeJob<T>[] {
    return this.jobs.filter((job) => job.status === 'completed');
  }

  failed(): FakeJob<T>[] {
    return this.jobs.filter((job) => job.status === 'failed');
  }
}
