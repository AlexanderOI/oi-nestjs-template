import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';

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
