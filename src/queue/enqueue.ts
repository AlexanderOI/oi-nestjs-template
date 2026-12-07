import type { JobsOptions } from 'bullmq';

/** The part of a BullMQ `Queue` addJob() uses (the test fake has it too). */
export interface Enqueuer {
  add(name: never, data: never, opts?: JobsOptions): Promise<unknown>;
}

/**
 * How long a producer waits for Redis to take a job before giving up.
 * QueueModule provides it (overridable, e.g. shorter in tests); inject it
 * with `@Inject(ENQUEUE_TIMEOUT_MS)`.
 */
export const ENQUEUE_TIMEOUT_MS = Symbol('ENQUEUE_TIMEOUT_MS');
export const DEFAULT_ENQUEUE_TIMEOUT_MS = 3000;

/** Thrown by addJob() when Redis did not take the job in time. */
export class EnqueueTimeoutError extends Error {
  constructor(name: string, timeoutMs: number) {
    super(
      `Could not queue job ${name} within ${timeoutMs} ms: is Redis reachable?`,
    );
    this.name = 'EnqueueTimeoutError';
  }
}

/**
 * `queue.add()` bounded by `timeoutMs`. Use it in every producer.
 *
 * With Redis unreachable, BullMQ's add() never settles: it waits for the
 * connection to become ready, and ioredis reconnects forever (checked on
 * bullmq 6.7.13: Queue.addJob awaits `queue.client`, RedisConnection's
 * `initializing`, which only settles on 'ready' or 'end'). ioredis's
 * `enableOfflineQueue: false` does not help: that wait happens before any
 * command is sent. So a request would hang instead of failing.
 *
 * After the timeout the add may still complete later (BullMQ keeps it
 * pending until Redis is back), so the job can run even though the caller
 * saw an error: jobs must be idempotent, and a fixed `jobId` makes the
 * caller's retry add nothing.
 */
export async function addJob<Q extends Enqueuer>(
  queue: Q,
  name: Parameters<Q['add']>[0],
  data: Parameters<Q['add']>[1],
  opts: JobsOptions,
  timeoutMs: number,
): Promise<Awaited<ReturnType<Q['add']>>> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new EnqueueTimeoutError(String(name), timeoutMs)),
      timeoutMs,
    );
  });
  try {
    // Promise.race handles a late rejection of add(): no unhandled rejection.
    return (await Promise.race([
      queue.add(name, data, opts),
      timeout,
    ])) as Awaited<ReturnType<Q['add']>>;
  } finally {
    clearTimeout(timer);
  }
}
