import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// AppModule validates the environment on import: vi.hoisted sets it first.
// 3 requests per minute for routes without their own limit (sign-in keeps 5).
const previousLimit = vi.hoisted(() => {
  const previous = process.env.THROTTLE_LIMIT;
  process.env.THROTTLE_LIMIT = '3';
  return previous;
});

// One app per test (the throttler counts in memory); building it needs more
// than Vitest's default 5 s when every e2e file runs in parallel.
describe('Rate limiting (e2e)', { timeout: 20_000 }, () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  afterEach(() => close());

  afterAll(() => {
    if (previousLimit === undefined) delete process.env.THROTTLE_LIMIT;
    else process.env.THROTTLE_LIMIT = previousLimit;
  });

  const signUp = (username: string) =>
    request(app.getHttpServer())
      .post('/auth/sign-up')
      .send({
        email: `${username}@example.com`,
        username,
        name: username,
        password: 'secret-123',
      })
      .expect(201);

  const tokenFor = async (username: string) => {
    const res = await request(app.getHttpServer())
      .post('/auth/sign-in')
      .send({ email: `${username}@example.com`, password: 'secret-123' })
      .expect(200);
    return res.body.accessToken as string;
  };

  it('allows 5 sign-in attempts per minute, then answers 429', async () => {
    ({ app, close } = await createTestApp({ rateLimit: true }));
    const attempt = () =>
      request(app.getHttpServer())
        .post('/auth/sign-in')
        .send({ email: 'nobody@example.com', password: 'wrong-password' });

    for (let i = 0; i < 5; i++) await attempt().expect(401);
    const blocked = await attempt().expect(429);

    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('allows 3 email change requests per hour, like the other email-sending routes', async () => {
    ({ app, close } = await createTestApp({ rateLimit: true }));
    await signUp('cleo');
    const token = await tokenFor('cleo');
    const ask = (n: number) =>
      request(app.getHttpServer())
        .post('/auth/change-email')
        .set('Authorization', `Bearer ${token}`)
        .send({
          newEmail: `cleo-${n}@example.com`,
          currentPassword: 'secret-123',
        });

    for (let i = 0; i < 3; i++) await ask(i).expect(202);
    await ask(3).expect(429);
  });

  it('counts signed-in users separately', async () => {
    ({ app, close } = await createTestApp({ rateLimit: true }));
    await signUp('ana');
    await signUp('luis');
    const ana = await tokenFor('ana');
    const luis = await tokenFor('luis');
    const me = (token: string) =>
      request(app.getHttpServer())
        .get('/auth/me')
        .set('Authorization', `Bearer ${token}`);

    for (let i = 0; i < 3; i++) await me(ana).expect(200);
    await me(ana).expect(429);
    // Same IP, another user: a fresh budget.
    await me(luis).expect(200);
  });
});
