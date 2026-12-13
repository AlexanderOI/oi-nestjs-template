import type { JobsOptions } from 'bullmq';
import { withTimeout } from '#/platform/utils/with-timeout';

export interface Enqueuer {
  add(name: never, data: never, opts?: JobsOptions): Promise<unknown>;
}

export class EnqueueTimeoutError extends Error {
  constructor(name: string, timeoutMs: number) {
    super(
      `Could not queue job ${name} within ${timeoutMs} ms: is Redis reachable?`,
    );
    this.name = 'EnqueueTimeoutError';
  }
}

// With Redis unreachable BullMQ's add() never settles: it awaits the connection
// before any command, so `enableOfflineQueue: false` doesn't help (bullmq
// 6.7.13). A timed-out add may still complete once Redis is back: jobs must be
// idempotent, and a fixed `jobId` makes the caller's retry add nothing.
export async function addJob<Q extends Enqueuer>(
  queue: Q,
  name: Parameters<Q['add']>[0],
  data: Parameters<Q['add']>[1],
  opts: JobsOptions,
  timeoutMs: number,
): Promise<Awaited<ReturnType<Q['add']>>> {
  const job = await withTimeout(
    queue.add(name, data, opts),
    timeoutMs,
    new EnqueueTimeoutError(String(name), timeoutMs),
  );

  return job as Awaited<ReturnType<Q['add']>>;
}
