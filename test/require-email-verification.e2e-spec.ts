import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// The environment is validated when AppModule is imported, so the variable
// has to be set before the imports: vi.hoisted runs first.
const previous = vi.hoisted(() => {
  const value = process.env.REQUIRE_EMAIL_VERIFICATION;
  process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
  return value;
});

describe('REQUIRE_EMAIL_VERIFICATION=true (e2e)', () => {
  let app: INestApplication<App>;
  let mailbox: InMemoryMailTransport;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, mailbox, close } = await createTestApp());
  });

  afterAll(async () => {
    await close();
    if (previous === undefined) delete process.env.REQUIRE_EMAIL_VERIFICATION;
    else process.env.REQUIRE_EMAIL_VERIFICATION = previous;
  });

  const ana = {
    email: 'ana@example.com',
    username: 'ana',
    name: 'Ana',
    password: 'secret-123',
  };
  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(path).send(body);

  it('refuses sign-in until the email is verified', async () => {
    await post('/auth/sign-up', ana).expect(201);

    const refused = await post('/auth/sign-in', {
      email: ana.email,
      password: ana.password,
    }).expect(403);
    expect(refused.body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Verify your email before signing in',
      code: 'email_not_verified',
    });

    const token = mailbox
      .assertSent({ to: ana.email })
      .link('/verify-email')
      .searchParams.get('token');
    await post('/auth/verify-email', { token }).expect(204);

    await post('/auth/sign-in', {
      email: ana.email,
      password: ana.password,
    }).expect(200);
  });

  it('still answers a wrong password with 401', async () => {
    await post('/auth/sign-in', {
      email: ana.email,
      password: 'wrong-password',
    }).expect(401);
  });
});
