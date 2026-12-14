import {
  BullModule,
  getQueueToken,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Inject, Injectable, Module } from '@nestjs/common';
import type { JobHandler, QueueJob } from '#/platform/queue/utils/job-handler';
import { workerProvider } from '#/platform/queue/worker.provider';
import { createTestApp } from './support/test-app.js';

@Injectable()
class EchoJobs implements JobHandler<{ text: string }> {
  readonly seen: string[] = [];

  handle(job: { data: { text: string } }) {
    this.seen.push(job.data.text);
    return Promise.resolve();
  }
}

@Processor('echo')
class EchoProcessor extends WorkerHost {
  constructor(@Inject(EchoJobs) private readonly jobs: EchoJobs) {
    super();
  }

  process(job: QueueJob<{ text: string }>) {
    return this.jobs.handle(job);
  }
}

@Module({
  imports: [BullModule.registerQueue({ name: 'echo' })],
  providers: [EchoJobs, workerProvider(EchoProcessor)],
})
class EchoModule {}

describe('Queues (e2e)', () => {
  let app: Awaited<ReturnType<typeof createTestApp>>['app'];
  let queues: Awaited<ReturnType<typeof createTestApp>>['queues'];
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, queues, close } = await createTestApp({
      imports: [EchoModule],
      queues: [{ name: 'echo', handler: EchoJobs }],
    }));
  });

  afterAll(() => close());

  it('replaces a registered queue with a fake that runs its job handler at once', async () => {
    expect(app.get(getQueueToken('echo'), { strict: false })).toBe(queues.echo);

    await queues.echo.add('say', { text: 'hello' });

    expect(app.get(EchoJobs, { strict: false }).seen).toEqual(['hello']);
    expect(queues.echo.completed()).toHaveLength(1);
  });

  it('starts no worker when QUEUE_WORKERS is false', () => {
    // The e2e project in vitest.config.ts sets it: no processor, so no worker on Redis.
    expect(app.get(EchoProcessor, { strict: false })).toBeNull();
  });
});
