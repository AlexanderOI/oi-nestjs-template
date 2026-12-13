import { withTimeout } from '#/platform/utils/with-timeout';

describe('withTimeout', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves with the value and leaves no timer behind', async () => {
    const result = withTimeout(Promise.resolve('ok'), 500, 'late');

    await expect(result).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes the rejection through and clears its timer', async () => {
    await expect(
      withTimeout(Promise.reject(new Error('boom')), 500, 'late'),
    ).rejects.toThrow('boom');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with an Error made from the message after the timeout', async () => {
    const result = withTimeout(new Promise(() => {}), 500, 'No answer');
    const outcome = expect(result).rejects.toThrow('No answer');
    await vi.advanceTimersByTimeAsync(500);

    await outcome;
  });

  it('rejects with the given error after the timeout', async () => {
    const error = new RangeError('too slow');
    const result = withTimeout(new Promise(() => {}), 500, error);
    const outcome = expect(result).rejects.toBe(error);
    await vi.advanceTimersByTimeAsync(500);

    await outcome;
  });

  // Vitest fails the run on an unhandled rejection.
  it('ignores a late rejection after the timeout', async () => {
    let fail!: (error: Error) => void;
    const pending = new Promise((_, reject) => (fail = reject as typeof fail));

    const result = withTimeout(pending, 100, 'late');
    const outcome = expect(result).rejects.toThrow('late');
    await vi.advanceTimersByTimeAsync(100);
    await outcome;
    fail(new Error('Connection is closed.'));
    vi.useRealTimers();
    await new Promise((resolve) => setImmediate(resolve));
  });
});
