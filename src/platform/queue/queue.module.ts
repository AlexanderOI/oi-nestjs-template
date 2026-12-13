import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QueueOptions } from 'bullmq';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import {
  DEFAULT_ENQUEUE_TIMEOUT_MS,
  DEFAULT_JOB_OPTIONS,
  ENQUEUE_TIMEOUT_MS,
} from '#/platform/queue/queue.constants';
import {
  REDIS_CLIENT,
  RedisClientShutdown,
} from '#/platform/queue/redis-client';
import { createRedisClient } from '#/platform/queue/utils/redis';

export function sharedQueueOptions(redisUrl: string): QueueOptions {
  return {
    connection: { url: redisUrl },
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  };
}

// Shutdown needs no code: @nestjs/bullmq closes workers in onModuleDestroy and
// Worker.close() waits for active jobs (@nestjs/bullmq 12.0.2, bullmq 6.7.13).
// That runs BEFORE Terminus's SHUTDOWN_DELAY_MS wait, so during it this
// instance processes no jobs. With Redis down, closing waits on the connections too.
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
        sharedQueueOptions(config.get('REDIS_URL', { infer: true })),
    }),
  ],
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
        createRedisClient(config.get('REDIS_URL', { infer: true })),
    },
    RedisClientShutdown,
    { provide: ENQUEUE_TIMEOUT_MS, useValue: DEFAULT_ENQUEUE_TIMEOUT_MS },
  ],
  exports: [REDIS_CLIENT, ENQUEUE_TIMEOUT_MS],
})
export class QueueModule {}
