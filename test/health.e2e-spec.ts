import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DATABASE_PING_TIMEOUT_MS } from '#/health/database.health';
import { REDIS_PING_TIMEOUT_MS } from '#/health/redis.health';
import type { FakeRedis } from './support/fake-redis.js';
import { createTestApp } from './support/test-app.js';

// A short ping timeout keeps the hung-database test fast.
const PING_TIMEOUT_MS = 200;

describe('Health (e2e)', () => {
  let app: INestApplication<App>;
  let db: Awaited<ReturnType<typeof createTestApp>>['db'];
  let redis: FakeRedis;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, db, redis, close } = await createTestApp({
      overrides: [
        { provide: DATABASE_PING_TIMEOUT_MS, useValue: PING_TIMEOUT_MS },
        { provide: REDIS_PING_TIMEOUT_MS, useValue: PING_TIMEOUT_MS },
      ],
    }));
  });

  afterAll(() => close());

  afterEach(() => vi.restoreAllMocks());

  it('answers /health without a token, the database or Redis', async () => {
    const execute = vi.spyOn(db, 'execute');
    const ping = vi.spyOn(redis, 'ping');
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toEqual({
      status: 'ok',
      info: {},
      error: {},
      details: {},
    });
    expect(execute).not.toHaveBeenCalled();
    expect(ping).not.toHaveBeenCalled();
  });

  it('answers /ready when the database and Redis respond', async () => {
    const res = await request(app.getHttpServer()).get('/ready').expect(200);
    expect(res.body).toEqual({
      status: 'ok',
      info: { database: { status: 'up' }, redis: { status: 'up' } },
      error: {},
      details: { database: { status: 'up' }, redis: { status: 'up' } },
    });
  });

  it('answers /ready with 503 and the reason when Redis is down', async () => {
    vi.spyOn(redis, 'ping').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = await request(app.getHttpServer()).get('/ready').expect(503);
    expect(res.body).toMatchObject({
      status: 'error',
      info: { database: { status: 'up' } },
      error: { redis: { status: 'down', message: 'ECONNREFUSED' } },
    });
  });

  it('answers /ready with 503 when Redis hangs', async () => {
    vi.spyOn(redis, 'ping').mockReturnValueOnce(new Promise(() => {}));
    const started = Date.now();
    const res = await request(app.getHttpServer()).get('/ready').expect(503);
    expect(Date.now() - started).toBeLessThan(PING_TIMEOUT_MS + 1000);
    expect(res.body).toMatchObject({
      status: 'error',
      error: {
        redis: {
          status: 'down',
          message: `No answer within ${PING_TIMEOUT_MS} ms`,
        },
      },
    });
  });

  it('answers /ready with 503 and the reason when the database is down', async () => {
    vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('connection lost'));
    const res = await request(app.getHttpServer()).get('/ready').expect(503);
    expect(res.body).toMatchObject({
      status: 'error',
      error: { database: { status: 'down', message: 'connection lost' } },
    });
  });

  it('answers /ready with 503 when the database hangs', async () => {
    vi.spyOn(db, 'execute').mockReturnValueOnce(
      new Promise(() => {}) as unknown as ReturnType<typeof db.execute>,
    );
    const started = Date.now();
    const res = await request(app.getHttpServer()).get('/ready').expect(503);
    expect(Date.now() - started).toBeLessThan(PING_TIMEOUT_MS + 1000);
    expect(res.body).toMatchObject({
      status: 'error',
      error: {
        database: {
          status: 'down',
          message: `No answer within ${PING_TIMEOUT_MS} ms`,
        },
      },
    });
  });

  it('no longer serves the Hello World sample', async () => {
    await request(app.getHttpServer()).get('/').expect(404);
  });
});
