import { FakeQueue } from '../../support/fake-queue.js';

describe('FakeQueue', () => {
  it('records each job and runs the handler at once', async () => {
    const handled: unknown[] = [];
    const queue = new FakeQueue('mail', {
      handle: (job) => {
        handled.push(job.data);
        return Promise.resolve('sent');
      },
    });

    const job = await queue.add('welcome', { to: 'ada@example.com' });

    expect(handled).toEqual([{ to: 'ada@example.com' }]);
    expect(job).toMatchObject({
      id: '1',
      name: 'welcome',
      data: { to: 'ada@example.com' },
      status: 'completed',
      returnvalue: 'sent',
    });
    expect(queue.jobs).toEqual([job]);
  });

  it('keeps a failing job as failed instead of throwing to the producer', async () => {
    const queue = new FakeQueue('mail', {
      handle: () => Promise.reject(new Error('SMTP down')),
    });

    const job = await queue.add('welcome', { to: 'ada@example.com' });

    expect(job).toMatchObject({ status: 'failed', failedReason: 'SMTP down' });
    expect(queue.failed()).toEqual([job]);
    expect(queue.completed()).toEqual([]);
  });

  it('ignores a job whose jobId is already queued, as BullMQ does', async () => {
    const handle = vi.fn(() => Promise.resolve());
    const queue = new FakeQueue('mail', { handle });

    const first = await queue.add('welcome', { n: 1 }, { jobId: 'welcome-1' });
    const again = await queue.add('welcome', { n: 2 }, { jobId: 'welcome-1' });

    expect(again).toBe(first);
    expect(queue.jobs).toHaveLength(1);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it("rejects a jobId with ':' like BullMQ, without recording or running it", async () => {
    const handle = vi.fn(() => Promise.resolve());
    const queue = new FakeQueue('mail', { handle });

    await expect(
      queue.add('welcome', { n: 1 }, { jobId: 'welcome:1' }),
    ).rejects.toThrow('Custom Id cannot contain :');
    expect(queue.jobs).toEqual([]);
    expect(handle).not.toHaveBeenCalled();
  });

  it('adds jobs in bulk', async () => {
    const queue = new FakeQueue('mail', { handle: () => Promise.resolve() });

    const jobs = await queue.addBulk([
      { name: 'a', data: 1 },
      { name: 'b', data: 2, opts: { jobId: 'b' } },
    ]);

    expect(jobs.map((job) => [job.id, job.name])).toEqual([
      ['1', 'a'],
      ['b', 'b'],
    ]);
  });

  it('only records jobs while it has no handler', async () => {
    const queue = new FakeQueue('mail');

    const job = await queue.add('welcome', {});

    expect(job.status).toBe('waiting');
  });
});
