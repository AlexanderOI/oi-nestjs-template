import { Controller, Get, UseFilters } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { DatabaseHealthIndicator } from '#/platform/health/database.health';
import { HealthCheckFilter } from '#/platform/health/health-check.filter';
import { RedisHealthIndicator } from '#/platform/health/redis.health';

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

  // Liveness: never touches the database or Redis.
  @Get('health')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.database.ping(),
      () => this.redis.ping(),
    ]);
  }
}
