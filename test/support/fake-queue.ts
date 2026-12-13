import type { JobsOptions } from 'bullmq';
import type { JobHandler } from '#/platform/queue/utils/job-handler';

export interface FakeJob<T = unknown> {
  id: string;
  name: string;
  data: T;
  opts: JobsOptions;
  status: 'waiting' | 'completed' | 'failed';
  returnvalue?: unknown;
  failedReason?: string;
}

// Runs the handler at once, each job once (no retries). Like BullMQ, a failing
// job never throws to the producer, a known `jobId` adds nothing, and ':' is
// rejected.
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
