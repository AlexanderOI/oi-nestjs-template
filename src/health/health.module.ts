import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TerminusModule } from '@nestjs/terminus';
import type { EnvironmentVariables } from '#/config/env.validation';
import {
  DATABASE_PING_TIMEOUT_MS,
  DatabaseHealthIndicator,
  DEFAULT_DATABASE_PING_TIMEOUT_MS,
} from '#/health/database.health';
import { HealthController } from '#/health/health.controller';
import {
  DEFAULT_REDIS_PING_TIMEOUT_MS,
  REDIS_PING_TIMEOUT_MS,
  RedisHealthIndicator,
} from '#/health/redis.health';
import { QueueModule } from '#/queue/queue.module';

@Module({
  imports: [
    QueueModule, // REDIS_CLIENT
    // On shutdown, Terminus's beforeApplicationShutdown hook marks the checks
    // as shutting down: from then on /health and /ready answer
    // 503 { status: 'shutting_down' }. On SIGTERM only, it then waits
    // SHUTDOWN_DELAY_MS before Nest closes the HTTP server and, after it, the
    // database. The server keeps serving requests during that wait, so the
    // load balancer sees the 503 and stops routing traffic first. Set the
    // delay above the load balancer's health-check interval; with 0 (the
    // default) the server closes at once. onModuleDestroy hooks have already
    // run when the wait starts: BullMQ workers have finished their jobs and
    // stopped (see QueueModule).
    TerminusModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        gracefulShutdownTimeoutMs: config.get('SHUTDOWN_DELAY_MS', {
          infer: true,
        }),
      }),
    }),
  ],
  controllers: [HealthController],
  providers: [
    DatabaseHealthIndicator,
    {
      provide: DATABASE_PING_TIMEOUT_MS,
      useValue: DEFAULT_DATABASE_PING_TIMEOUT_MS,
    },
    RedisHealthIndicator,
    { provide: REDIS_PING_TIMEOUT_MS, useValue: DEFAULT_REDIS_PING_TIMEOUT_MS },
  ],
})
export class HealthModule {}
