import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';

/**
 * A Redis connection of the app's own, for the /ready check: BullMQ keeps
 * its connections to itself. Inject it with `@Inject(REDIS_CLIENT)`.
 */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

/** The part of an ioredis client the app uses (the test fake has it too). */
export interface RedisClient {
  readonly status: string;
  connect(): Promise<void>;
  ping(): Promise<string>;
  quit(): Promise<unknown>;
  disconnect(): void;
}

const logger = new Logger('RedisClient');

/**
 * Connects on the first ping, not at startup, so the app boots (and the e2e
 * tests run) without Redis. With the offline queue off, a ping while Redis
 * is unreachable fails at once instead of waiting for a reconnection.
 */
export function createRedisClient(url: string): Redis {
  const client = new Redis(url, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectionName: 'readiness',
  });
  // ioredis keeps reconnecting on its own; /ready reports the outage.
  client.on('error', (error: Error) =>
    logger.debug(`Redis connection error: ${error.message}`),
  );
  return client;
}

/**
 * PING, connecting first when the client has never connected (`wait`) or a
 * failed first connection ended it (`end`).
 */
export async function pingRedis(client: RedisClient): Promise<string> {
  if (client.status === 'wait' || client.status === 'end') {
    await client.connect();
  }
  return client.ping();
}

/** Closes REDIS_CLIENT when the app shuts down. */
@Injectable()
export class RedisClientShutdown implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly client: RedisClient) {}

  async onApplicationShutdown() {
    if (this.client.status === 'ready') {
      // QUIT lets pending replies arrive; drop the socket if it fails.
      await this.client.quit().catch(() => this.client.disconnect());
    } else if (this.client.status !== 'end') {
      // Never connected, or reconnecting: QUIT would try to connect first.
      this.client.disconnect();
    }
  }
}
