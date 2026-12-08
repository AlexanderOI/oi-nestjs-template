import { Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { RedisHealthIndicator } from '#/platform/health/redis.health';
import { FakeRedis } from '../../../support/fake-redis.js';

function indicatorFor(redis: FakeRedis, timeoutMs = 50) {
  return new RedisHealthIndicator(
    redis,
    new HealthIndicatorService(),
    timeoutMs,
  );
}

describe('RedisHealthIndicator', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('is up when Redis answers the ping', async () => {
    await expect(indicatorFor(new FakeRedis()).ping()).resolves.toEqual({
      redis: { status: 'up' },
    });
  });

  it('is down with the reason, and logs it, when the ping rejects', async () => {
    const redis = new FakeRedis();
    vi.spyOn(redis, 'ping').mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(indicatorFor(redis).ping()).resolves.toEqual({
      redis: { status: 'down', message: 'ECONNREFUSED' },
    });
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      'Redis ping failed: ECONNREFUSED',
      expect.any(String),
    );
  });

  it('is down after the timeout when the ping hangs', async () => {
    vi.useFakeTimers();
    const redis = new FakeRedis();
    vi.spyOn(redis, 'ping').mockReturnValue(new Promise(() => {}));

    const result = indicatorFor(redis, 3000).ping();
    await vi.advanceTimersByTimeAsync(3000);
    await expect(result).resolves.toEqual({
      redis: { status: 'down', message: 'No answer within 3000 ms' },
    });
  });

  it('clears its timer once the ping answers', async () => {
    vi.useFakeTimers();
    await indicatorFor(new FakeRedis(), 3000).ping();
    expect(vi.getTimerCount()).toBe(0);
  });
});
