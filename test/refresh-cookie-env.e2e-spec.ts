import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { refreshCookieOf } from './support/refresh-cookie.js';
import { createTestApp } from './support/test-app.js';

// AppModule validates the environment on import: vi.hoisted sets it first.
// Vitest isolates every test file, and afterAll restores it anyway.
const previous = vi.hoisted(() => {
  const settings: Record<string, string> = {
    REFRESH_COOKIE_SAME_SITE: 'strict',
    REFRESH_COOKIE_DOMAIN: '.example.test',
    REFRESH_COOKIE_SECURE: 'false',
  };
  const values = Object.fromEntries(
    Object.keys(settings).map((name) => [name, process.env[name]]),
  );
  Object.assign(process.env, settings);
  return values;
});

// frontend-readiness T4 (S3, S11): the REFRESH_COOKIE_* settings reach the
// Set-Cookie header.
describe('REFRESH_COOKIE_* settings (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  const user = {
    email: 'ana@example.com',
    username: 'ana',
    name: 'Ana',
    password: 'secret-123',
  };
  const ATTRIBUTES = {
    domain: '.example.test',
    'max-age': '2592000',
    path: '/auth',
    httponly: true,
    samesite: 'Strict',
  };

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
    await request(app.getHttpServer())
      .post('/auth/sign-up')
      .send(user)
      .expect(201);
  });

  afterAll(async () => {
    await close();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('sets the cookie with the Domain and SameSite given, and no Secure', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/sign-in')
      .send({ email: user.email, password: user.password })
      .expect(200);

    expect(refreshCookieOf(res)).toEqual({
      value: expect.any(String),
      attributes: ATTRIBUTES,
    });
  });

  it('clears it with the same Domain and SameSite', async () => {
    const signedIn = await request(app.getHttpServer())
      .post('/auth/sign-in')
      .send({ email: user.email, password: user.password })
      .expect(200);
    const cookie = refreshCookieOf(signedIn)!.value;

    const res = await request(app.getHttpServer())
      .post('/auth/sign-out')
      .set('Cookie', `refresh_token=${encodeURIComponent(cookie)}`)
      .expect(204);

    expect(refreshCookieOf(res)).toEqual({
      value: '',
      attributes: { ...ATTRIBUTES, 'max-age': '0' },
    });
  });
});
