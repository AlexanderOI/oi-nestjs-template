import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

export interface RedisClient {
  readonly status: string;
  connect(): Promise<void>;
  once(event: string, listener: (arg?: unknown) => void): unknown;
  off(event: string, listener: (arg?: unknown) => void): unknown;
  ping(): Promise<string>;
  quit(): Promise<unknown>;
  disconnect(): void;
}

const logger = new Logger('RedisClient');

// The app's own connection for /ready: BullMQ keeps its connections to itself.
// Connects on the first ping so the app boots without Redis. Offline queue off:
// a ping while Redis is unreachable fails at once instead of waiting. ioredis
// keeps reconnecting on its own and /ready reports the outage, so errors are
// only debug logs.
export function createRedisClient(url: string): Redis {
  const client = new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectionName: 'readiness',
  });

  client.on('error', (error: Error) =>
    logger.debug(`Redis connection error: ${error.message}`),
  );

  return client;
}

// With the offline queue off, a PING during connection setup fails at once, so
// wait for a connection in progress, or start one (`wait`, `end`).
export async function pingRedis(client: RedisClient): Promise<string> {
  if (client.status === 'wait' || client.status === 'end') {
    await client.connect();
  } else if (client.status === 'connecting' || client.status === 'connect') {
    await untilReady(client);
  }

  return client.ping();
}

function untilReady(client: RedisClient): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      client.off('ready', onReady);
      client.off('error', onError);
      client.off('close', onClosed);
      client.off('end', onClosed);
    };

    const fail = (error: unknown) => {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    const onReady = () => {
      cleanup();
      resolve();
    };

    const onError = (error?: unknown) =>
      fail(error ?? new Error('Redis connection error'));

    const onClosed = () => fail(new Error('Redis connection closed'));

    client.once('ready', onReady);
    client.once('error', onError);
    client.once('close', onClosed);
    client.once('end', onClosed);
  });
}

@Injectable()
export class RedisClientShutdown implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly client: RedisClient) {}

  // QUIT lets pending replies arrive; the socket is dropped when it fails, or
  // when never connected or reconnecting, where QUIT would try to connect first.
  async onApplicationShutdown() {
    if (this.client.status === 'ready') {
      await this.client.quit().catch(() => this.client.disconnect());
    } else if (this.client.status !== 'end') {
      this.client.disconnect();
    }
  }
}
