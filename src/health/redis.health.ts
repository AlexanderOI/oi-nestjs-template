import { Inject, Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import {
  pingRedis,
  REDIS_CLIENT,
  type RedisClient,
} from '#/queue/redis-client';

/** How long /ready waits for Redis before answering it is down. */
export const REDIS_PING_TIMEOUT_MS = Symbol('REDIS_PING_TIMEOUT_MS');
export const DEFAULT_REDIS_PING_TIMEOUT_MS = 3000;

@Injectable()
export class RedisHealthIndicator {
  private readonly logger = new Logger(RedisHealthIndicator.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: RedisClient,
    private readonly indicator: HealthIndicatorService,
    @Inject(REDIS_PING_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async ping() {
    const check = this.indicator.check('redis');
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`No answer within ${this.timeoutMs} ms`)),
        this.timeoutMs,
      );
    });
    try {
      // A hung Redis must answer "down", not hang the probe.
      await Promise.race([pingRedis(this.redis), timeout]);
      return check.up();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Redis ping failed: ${message}`,
        error instanceof Error ? error.stack : undefined,
      );
      return check.down({ message });
    } finally {
      clearTimeout(timer);
    }
  }
}
