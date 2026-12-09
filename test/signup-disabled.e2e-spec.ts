import type { INestApplication } from '@nestjs/common';
import { count } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { companies, users } from '#/schema';
import { createTestApp } from './support/test-app.js';

// AppModule validates the environment on import: vi.hoisted sets it first.
// createTestApp() can only replace providers, not this validated config, so
// the variable is set here. It is safe: Vitest isolates every test file (its
// own fork, the default `isolate: true`), so no other spec sees it, and
// afterAll restores it anyway.
const previous = vi.hoisted(() => {
  const value = process.env.SIGNUP_ENABLED;
  process.env.SIGNUP_ENABLED = 'false';
  return value;
});

// users-roles-crud S5, applied by companies S5.
describe('SIGNUP_ENABLED=false (e2e)', () => {
  let app: INestApplication<App>;
  let db: Awaited<ReturnType<typeof createTestApp>>['db'];
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, db, close } = await createTestApp());
  });

  afterAll(async () => {
    await close();
    if (previous === undefined) delete process.env.SIGNUP_ENABLED;
    else process.env.SIGNUP_ENABLED = previous;
  });

  it('refuses public sign-up with 403 signup_disabled and creates nothing', async () => {
    const { body } = await request(app.getHttpServer())
      .post('/auth/sign-up')
      .send({
        email: 'ana@example.com',
        username: 'ana',
        name: 'Ana',
        password: 'secret-123',
      })
      .expect(403);

    expect(body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Sign-up is disabled',
      code: 'signup_disabled',
    });
    expect((await db.select({ n: count() }).from(users))[0].n).toBe(0);
    expect((await db.select({ n: count() }).from(companies))[0].n).toBe(0);
  });
});
