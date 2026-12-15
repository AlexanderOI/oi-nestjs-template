import { Inject, Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { REDIS_PING_TIMEOUT_MS } from '#/platform/health/health.constants';
import { REDIS_CLIENT, type RedisClient } from '#/platform/queue/redis-client';
import { pingRedis } from '#/platform/queue/utils/redis';
import { withTimeout } from '#/platform/utils/with-timeout';

@Injectable()
export class RedisHealthIndicator {
  private readonly logger = new Logger(RedisHealthIndicator.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: RedisClient,
    private readonly healthIndicatorService: HealthIndicatorService,
    @Inject(REDIS_PING_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async ping() {
    const check = this.healthIndicatorService.check('redis');

    try {
      await withTimeout(
        pingRedis(this.redis),
        this.timeoutMs,
        `No answer within ${this.timeoutMs} ms`,
      );
      return check.up();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Redis ping failed: ${message}`,
        error instanceof Error ? error.stack : undefined,
      );

      return check.down({ message });
    }
  }
}
