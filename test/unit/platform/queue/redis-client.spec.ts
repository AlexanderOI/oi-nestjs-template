import {
  createRedisClient,
  pingRedis,
  RedisClientShutdown,
} from '#/platform/queue/redis-client';
import { FakeRedis } from '../../../support/fake-redis.js';

describe('createRedisClient', () => {
  it('does not connect until it is used, and fails fast while offline', () => {
    const client = createRedisClient('redis://user:pass@cache.test:6380/2');
    try {
      expect(client.status).toBe('wait');
      expect(client.options).toMatchObject({
        host: 'cache.test',
        port: 6380,
        db: 2,
        lazyConnect: true,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
      });
    } finally {
      client.disconnect();
    }
  });
});

describe('pingRedis', () => {
  it.each(['wait', 'end'])(
    'connects first when the status is %s',
    async (status) => {
      const redis = new FakeRedis();
      redis.status = status;
      const connect = vi.spyOn(redis, 'connect');

      await expect(pingRedis(redis)).resolves.toBe('PONG');
      expect(connect).toHaveBeenCalledOnce();
    },
  );

  it.each(['ready', 'reconnecting'])(
    'pings without connecting when the status is %s',
    async (status) => {
      const redis = new FakeRedis();
      redis.status = status;
      const connect = vi.spyOn(redis, 'connect');

      await expect(pingRedis(redis)).resolves.toBe('PONG');
      expect(connect).not.toHaveBeenCalled();
    },
  );

  it('waits for the connection in progress when the status is connecting', async () => {
    const redis = new FakeRedis();
    redis.status = 'connecting';
    const connect = vi.spyOn(redis, 'connect');
    const ping = vi.spyOn(redis, 'ping');

    const pong = pingRedis(redis);
    await new Promise((resolve) => setImmediate(resolve));
    expect(ping).not.toHaveBeenCalled();
    redis.status = 'ready';
    redis.emit('ready');

    await expect(pong).resolves.toBe('PONG');
    expect(connect).not.toHaveBeenCalled();
    expect(redis.eventNames()).toEqual([]);
  });

  it('rejects when the connection in progress fails', async () => {
    const redis = new FakeRedis();
    redis.status = 'connecting';
    const ping = vi.spyOn(redis, 'ping');

    const pong = pingRedis(redis);
    redis.emit('error', new Error('ECONNREFUSED'));

    await expect(pong).rejects.toThrow('ECONNREFUSED');
    expect(ping).not.toHaveBeenCalled();
    expect(redis.eventNames()).toEqual([]);
  });

  it('shares one connection between concurrent first pings', async () => {
    const redis = new FakeRedis();
    redis.status = 'wait';
    const connect = vi.spyOn(redis, 'connect');

    await expect(
      Promise.all([pingRedis(redis), pingRedis(redis)]),
    ).resolves.toEqual(['PONG', 'PONG']);
    expect(connect).toHaveBeenCalledOnce();
  });

  it('rejects when the connection fails', async () => {
    const redis = new FakeRedis();
    redis.status = 'wait';
    vi.spyOn(redis, 'connect').mockRejectedValue(new Error('ECONNREFUSED'));
    const ping = vi.spyOn(redis, 'ping');

    await expect(pingRedis(redis)).rejects.toThrow('ECONNREFUSED');
    expect(ping).not.toHaveBeenCalled();
  });
});

describe('RedisClientShutdown', () => {
  it('sends QUIT to a connected client', async () => {
    const redis = new FakeRedis();
    const quit = vi.spyOn(redis, 'quit');
    const disconnect = vi.spyOn(redis, 'disconnect');

    await new RedisClientShutdown(redis).onApplicationShutdown();
    expect(quit).toHaveBeenCalledOnce();
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('drops the socket when QUIT fails', async () => {
    const redis = new FakeRedis();
    vi.spyOn(redis, 'quit').mockRejectedValue(
      new Error('Connection is closed'),
    );
    const disconnect = vi.spyOn(redis, 'disconnect');

    await new RedisClientShutdown(redis).onApplicationShutdown();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it.each(['wait', 'reconnecting'])(
    'disconnects without QUIT when the status is %s',
    async (status) => {
      const redis = new FakeRedis();
      redis.status = status;
      const quit = vi.spyOn(redis, 'quit');
      const disconnect = vi.spyOn(redis, 'disconnect');

      await new RedisClientShutdown(redis).onApplicationShutdown();
      expect(quit).not.toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalledOnce();
    },
  );

  it('does nothing when the client already ended', async () => {
    const redis = new FakeRedis();
    redis.status = 'end';
    const quit = vi.spyOn(redis, 'quit');
    const disconnect = vi.spyOn(redis, 'disconnect');

    await new RedisClientShutdown(redis).onApplicationShutdown();
    expect(quit).not.toHaveBeenCalled();
    expect(disconnect).not.toHaveBeenCalled();
  });
});
