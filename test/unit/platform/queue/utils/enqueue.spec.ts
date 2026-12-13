import type { Queue } from 'bullmq';
import { DEFAULT_ENQUEUE_TIMEOUT_MS } from '#/platform/queue/queue.constants';
import { addJob, EnqueueTimeoutError } from '#/platform/queue/utils/enqueue';

describe('addJob', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('waits 3 s by default', () => {
    expect(DEFAULT_ENQUEUE_TIMEOUT_MS).toBe(3000);
  });

  it('adds the job and returns it, leaving no timer behind', async () => {
    const add = vi.fn().mockResolvedValue({ id: 'r-1' });
    const queue = { add } as unknown as Queue<{ n: number }>;

    await expect(
      addJob(queue, 'report', { n: 1 }, { jobId: 'r-1' }, 500),
    ).resolves.toEqual({ id: 'r-1' });
    expect(add).toHaveBeenCalledExactlyOnceWith(
      'report',
      { n: 1 },
      { jobId: 'r-1' },
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with EnqueueTimeoutError when add() never settles', async () => {
    const queue = {
      add: vi.fn(() => new Promise(() => {})),
    } as unknown as Queue<{ n: number }>;

    const added = addJob(queue, 'report', { n: 1 }, {}, 500);
    const outcome = expect(added).rejects.toBeInstanceOf(EnqueueTimeoutError);
    await vi.advanceTimersByTimeAsync(500);

    await outcome;
    await expect(added).rejects.toThrow(
      'Could not queue job report within 500 ms: is Redis reachable?',
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  // Vitest fails the run on an unhandled rejection.
  it('ignores a late rejection of add() after the timeout', async () => {
    let fail!: (error: Error) => void;
    const queue = {
      add: vi.fn(
        () => new Promise((_, reject) => (fail = reject as typeof fail)),
      ),
    } as unknown as Queue<{ n: number }>;

    const added = addJob(queue, 'report', { n: 1 }, {}, 100);
    const outcome = expect(added).rejects.toBeInstanceOf(EnqueueTimeoutError);
    await vi.advanceTimersByTimeAsync(100);
    await outcome;
    fail(new Error('Connection is closed.'));
    vi.useRealTimers();
    await new Promise((resolve) => setImmediate(resolve));
  });
});
