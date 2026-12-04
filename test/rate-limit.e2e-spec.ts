import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// Each test gets its own app: the throttler counts in memory, per app.
describe('Rate limiting (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;
  const previousLimit = process.env.THROTTLE_LIMIT;

  afterEach(async () => {
    await close();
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

  it('counts signed-in users separately', async () => {
    process.env.THROTTLE_LIMIT = '3';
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
