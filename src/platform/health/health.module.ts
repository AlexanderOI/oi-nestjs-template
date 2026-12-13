import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TerminusModule } from '@nestjs/terminus';
import type { EnvironmentVariables } from '#/platform/config/env.validation';
import { DatabaseHealthIndicator } from '#/platform/health/database.health';
import {
  DATABASE_PING_TIMEOUT_MS,
  DEFAULT_DATABASE_PING_TIMEOUT_MS,
  DEFAULT_REDIS_PING_TIMEOUT_MS,
  REDIS_PING_TIMEOUT_MS,
} from '#/platform/health/health.constants';
import { HealthController } from '#/platform/health/health.controller';
import { RedisHealthIndicator } from '#/platform/health/redis.health';
import { QueueModule } from '#/platform/queue/queue.module';

// On SIGTERM the checks answer 503 shutting_down while the server keeps serving
// for SHUTDOWN_DELAY_MS, so the load balancer stops routing first. Workers have
// already stopped by then (see QueueModule).
@Module({
  imports: [
    QueueModule,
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
