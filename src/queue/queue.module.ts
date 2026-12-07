import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QueueOptions } from 'bullmq';
import type { EnvironmentVariables } from '#/config/env.validation';
import { DEFAULT_JOB_OPTIONS } from '#/queue/queue.constants';
import {
  createRedisClient,
  REDIS_CLIENT,
  RedisClientShutdown,
} from '#/queue/redis-client';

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
 * runs no worker. It also exports REDIS_CLIENT, the app's own Redis
 * connection for the /ready check, opened on the first ping.
 *
 * Shutdown (checked on @nestjs/bullmq 12.0.2, bullmq 6.7.13, @nestjs/core):
 * no code is needed, workers close gracefully on their own.
 * - Nest's close runs onModuleDestroy, beforeApplicationShutdown, closes the
 *   HTTP server, then onApplicationShutdown
 *   (@nestjs/core/nest-application-context.js:164-167).
 * - @nestjs/bullmq's BullExplorer closes every worker in onModuleDestroy
 *   (@nestjs/bullmq/dist/bull.explorer.js:33-34), the first phase; each queue
 *   closes its workers again (a no-op) and itself in onApplicationShutdown
 *   (bull.providers.js:65-69).
 * - Worker.close() without `force` stops fetching jobs and waits for the jobs
 *   in progress to finish (bullmq/dist/esm/classes/worker.js:791-812, the main
 *   loop at :296 runs until the active jobs drain).
 * So workers finish their current jobs and stop BEFORE Terminus's
 * SHUTDOWN_DELAY_MS wait (a beforeApplicationShutdown hook): during the wait
 * the API still serves and queues still accept jobs, but this instance
 * processes none; they wait in Redis for another worker or the next start.
 * The orchestrator's kill grace period must cover the longest job plus
 * SHUTDOWN_DELAY_MS.
 */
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
  ],
  exports: [REDIS_CLIENT],
})
export class QueueModule {}
