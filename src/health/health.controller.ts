import { Controller, Get, UseFilters } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { DatabaseHealthIndicator } from '#/health/database.health';
import { HealthCheckFilter } from '#/health/health-check.filter';
import { RedisHealthIndicator } from '#/health/redis.health';

// Probes for the orchestrator: no token, no rate limit.
@Public()
@SkipThrottle()
@UseFilters(HealthCheckFilter)
@Controller()
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: DatabaseHealthIndicator,
    private readonly redis: RedisHealthIndicator,
  ) {}

  /** Liveness: the process is up. Never touches the database or Redis. */
  @Get('health')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  /** Readiness: the app can serve requests (its database and Redis answer). */
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.database.ping(),
      () => this.redis.ping(),
    ]);
  }
}
