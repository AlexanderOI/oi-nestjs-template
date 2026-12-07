import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { workerProvider } from '#/queue/worker.provider';

@Injectable()
class GreetJobs {
  handle(job: { data: { name: string } }) {
    return Promise.resolve(`Hi ${job.data.name}`);
  }
}

@Processor('greet')
class GreetProcessor extends WorkerHost {
  constructor(@Inject(GreetJobs) private readonly jobs: GreetJobs) {
    super();
  }

  process(job: { data: { name: string } }) {
    return this.jobs.handle(job);
  }
}

async function compile(queueWorkers: boolean) {
  return Test.createTestingModule({
    providers: [
      GreetJobs,
      workerProvider(GreetProcessor),
      {
        provide: ConfigService,
        useValue: {
          get: (key: string) =>
            key === 'QUEUE_WORKERS' ? queueWorkers : undefined,
        },
      },
    ],
  }).compile();
}

describe('workerProvider', () => {
  it('creates the processor with its dependencies when QUEUE_WORKERS is true', async () => {
    const moduleRef = await compile(true);

    const processor = moduleRef.get(GreetProcessor);
    expect(processor).toBeInstanceOf(GreetProcessor);
    await expect(processor.process({ data: { name: 'Ada' } })).resolves.toBe(
      'Hi Ada',
    );
    await moduleRef.close();
  });

  it('registers no processor when QUEUE_WORKERS is false, so no worker starts', async () => {
    const moduleRef = await compile(false);

    expect(moduleRef.get(GreetProcessor)).toBeNull();
    // The job logic stays available, e.g. for the fake queue in tests.
    expect(moduleRef.get(GreetJobs)).toBeInstanceOf(GreetJobs);
    await moduleRef.close();
  });
});
