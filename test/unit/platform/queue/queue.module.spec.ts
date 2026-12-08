import { getSharedConfigToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DEFAULT_JOB_OPTIONS } from '#/platform/queue/queue.constants';
import { QueueModule, sharedQueueOptions } from '#/platform/queue/queue.module';
import { REDIS_CLIENT } from '#/platform/queue/redis-client';
import type { Redis } from 'ioredis';

describe('sharedQueueOptions', () => {
  it('connects to REDIS_URL with the default job options', () => {
    expect(sharedQueueOptions('rediss://user:pass@cache.test:6380/1')).toEqual({
      connection: { url: 'rediss://user:pass@cache.test:6380/1' },
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
  });
});

describe('DEFAULT_JOB_OPTIONS', () => {
  it('retries 5 times with exponential backoff', () => {
    expect(DEFAULT_JOB_OPTIONS.attempts).toBe(5);
    expect(DEFAULT_JOB_OPTIONS.backoff).toEqual({
      type: 'exponential',
      delay: 1000,
    });
  });

  it('removes completed and failed jobs, keeping a bounded history', () => {
    expect(DEFAULT_JOB_OPTIONS.removeOnComplete).toEqual({
      age: 24 * 3600,
      count: 1000,
    });
    expect(DEFAULT_JOB_OPTIONS.removeOnFail).toEqual({
      age: 7 * 24 * 3600,
      count: 5000,
    });
  });
});

describe('QueueModule', () => {
  it('shares the validated REDIS_URL with every queue', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ REDIS_URL: 'redis://cache.test:6379' })],
        }),
        QueueModule,
      ],
    }).compile();

    expect(moduleRef.get(getSharedConfigToken(), { strict: false })).toEqual(
      sharedQueueOptions('redis://cache.test:6379'),
    );
    await moduleRef.close();
  });

  it('provides REDIS_CLIENT on REDIS_URL without connecting, and closes it', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ REDIS_URL: 'redis://cache.test:6379/3' })],
        }),
        QueueModule,
      ],
    }).compile();
    await moduleRef.init();

    const client = moduleRef.get<Redis>(REDIS_CLIENT);
    expect(client.status).toBe('wait');
    expect(client.options).toMatchObject({
      host: 'cache.test',
      port: 6379,
      db: 3,
    });

    await moduleRef.close();
    expect(client.status).toBe('end');
  });
});
