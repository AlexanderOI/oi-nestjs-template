import type { RedisClient } from '#/queue/redis-client';

/**
 * An in-memory stand-in for REDIS_CLIENT: connected, and `ping()` answers
 * 'PONG'. Spy on its methods (`vi.spyOn(redis, 'ping')`) to simulate an
 * outage or a hang.
 */
export class FakeRedis implements RedisClient {
  status = 'ready';

  connect(): Promise<void> {
    this.status = 'ready';
    return Promise.resolve();
  }

  ping(): Promise<string> {
    return Promise.resolve('PONG');
  }

  quit(): Promise<unknown> {
    this.status = 'end';
    return Promise.resolve('OK');
  }

  disconnect(): void {
    this.status = 'end';
  }
}
