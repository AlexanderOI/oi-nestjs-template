import { Controller, Get, UseFilters } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { DatabaseHealthIndicator } from '#/platform/health/database.health';
import { HealthCheckFilter } from '#/platform/health/health-check.filter';
import { RedisHealthIndicator } from '#/platform/health/redis.health';

// @HealthCheck() documents the 200 and 503 (Terminus) bodies.
@ApiTags('health')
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
  @ApiOperation({
    summary: 'Liveness: the process is up',
    description:
      'Checks neither the database nor Redis. 503 `shutting_down` while the app shuts down.',
  })
  @Get('health')
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  @ApiOperation({
    summary: 'Readiness: the database and Redis answer',
    description:
      'Pings PostgreSQL and Redis, each with a 3 s timeout. 503 names the check that is down, or says `shutting_down` while the app shuts down.',
  })
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.database.ping(),
      () => this.redis.ping(),
    ]);
  }
}
