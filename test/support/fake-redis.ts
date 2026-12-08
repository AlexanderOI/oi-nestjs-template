import { EventEmitter } from 'node:events';
import type { RedisClient } from '#/queue/redis-client';

/**
 * An in-memory stand-in for REDIS_CLIENT: connected, and `ping()` answers
 * 'PONG'. Spy on its methods (`vi.spyOn(redis, 'ping')`) to simulate an
 * outage or a hang. Like ioredis, connect() refuses a second connection and
 * becomes ready asynchronously.
 */
export class FakeRedis extends EventEmitter implements RedisClient {
  status = 'ready';

  connect(): Promise<void> {
    if (['connecting', 'connect', 'ready'].includes(this.status)) {
      return Promise.reject(new Error('Redis is already connecting/connected'));
    }
    this.status = 'connecting';
    return new Promise((resolve) =>
      setImmediate(() => {
        this.status = 'ready';
        this.emit('ready');
        resolve();
      }),
    );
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
