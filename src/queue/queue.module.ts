import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QueueOptions } from 'bullmq';
import type { EnvironmentVariables } from '#/config/env.validation';
import { DEFAULT_JOB_OPTIONS } from '#/queue/queue.constants';

/** What every queue shares: the Redis connection and the job defaults. */
export function sharedQueueOptions(redisUrl: string): QueueOptions {
  return {
    connection: { url: redisUrl },
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  };
}

/**
 * BullMQ's shared configuration. It only holds options: nothing connects to
 * Redis until a feature registers a queue with `BullModule.registerQueue()`.
 * Feature processors go through `workerProvider()`, so QUEUE_WORKERS=false
 * runs no worker.
 */
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
        sharedQueueOptions(config.get('REDIS_URL', { infer: true })),
    }),
  ],
})
export class QueueModule {}
