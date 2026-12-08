import { EventEmitter } from 'node:events';
import type { RedisClient } from '#/platform/queue/redis-client';

// Like ioredis, connect() refuses a second connection and becomes ready
// asynchronously.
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
