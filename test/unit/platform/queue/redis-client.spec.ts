import { RedisClientShutdown } from '#/platform/queue/redis-client';
import { FakeRedis } from '../../../support/fake-redis.js';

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
