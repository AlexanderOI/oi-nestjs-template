import { type INestApplication, Logger } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { users } from '#/schema';
import { createTestApp } from './support/test-app.js';

describe('Account (e2e)', () => {
  let app: INestApplication<App>;
  let mailbox: InMemoryMailTransport;
  let db: Awaited<ReturnType<typeof createTestApp>>['db'];
  let queues: Awaited<ReturnType<typeof createTestApp>>['queues'];
  let close: () => Promise<void>;
  let seq = 0;

  beforeAll(async () => {
    ({ app, mailbox, db, queues, close } = await createTestApp());
  });

  afterAll(() => close());

  afterEach(() => vi.restoreAllMocks());

  // These clients keep the refresh token themselves (no cookie).
  const post = (path: string, body: object = {}, token?: string) => {
    const req = request(app.getHttpServer())
      .post(path)
      .set('X-Auth-Transport', 'body')
      .send(body);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const me = (token: string) =>
    request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`);

  const newUser = async () => {
    const username = `user_${++seq}`;
    const user = {
      email: `${username}@example.com`,
      username,
      name: username,
      password: 'secret-123',
    };
    await post('/auth/sign-up', user).expect(201);
    return user;
  };
  const signIn = async (email: string, password: string) =>
    (await post('/auth/sign-in', { email, password }).expect(200)).body as {
      accessToken: string;
      refreshToken: string;
    };
  // Links are sent after the request returns (password reset), so wait for them.
  const tokenFrom = async (to: string, path: string) => {
    const mail = await vi.waitFor(() => mailbox.assertSent({ to }));
    const link = mail.link(path);
    expect(link.origin).toBe('http://app.test');
    return link.searchParams.get('token')!;
  };

  describe('email verification', () => {
    it('sends a link at sign-up that verifies the email once', async () => {
      const user = await newUser();
      const token = await tokenFrom(user.email, '/verify-email');
      const { accessToken } = await signIn(user.email, user.password);

      expect((await me(accessToken)).body.verified).toBe(false);
      await post('/auth/verify-email', { token }).expect(204);
      expect((await me(accessToken)).body.verified).toBe(true);

      await post('/auth/verify-email', { token }).expect(400);
    });

    it('rejects an unknown or empty token', async () => {
      await post('/auth/verify-email', { token: 'not-a-token' }).expect(400);
      await post('/auth/verify-email', { token: '' }).expect(400);
    });

    it('resends a link to a signed-in, unverified user', async () => {
      const user = await newUser();
      const { accessToken } = await signIn(user.email, user.password);
      mailbox.clear();

      await post('/auth/verify-email/resend', {}, accessToken).expect(202);
      const token = await tokenFrom(user.email, '/verify-email');
      await post('/auth/verify-email', { token }).expect(204);

      mailbox.clear();
      await post('/auth/verify-email/resend', {}, accessToken).expect(202);
      mailbox.assertNotSent({ to: user.email });
    });

    describe('when the mail transport fails', () => {
      // The failures are logged on purpose: keep the test output clean.
      const failMail = () => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        return vi
          .spyOn(mailbox, 'send')
          .mockRejectedValue(new Error('SMTP connection refused'));
      };

      it('still creates the account at sign-up', async () => {
        const send = failMail();

        const user = await newUser();

        expect(send).toHaveBeenCalled();
        vi.restoreAllMocks();
        const { accessToken } = await signIn(user.email, user.password);
        expect((await me(accessToken)).body).toMatchObject({
          email: user.email,
          verified: false,
        });
      });

      // The request only adds the job; BullMQ retries the failed send later.
      it('still accepts the resend, and the mail job fails', async () => {
        const user = await newUser();
        const { accessToken } = await signIn(user.email, user.password);
        const send = failMail();

        await post('/auth/verify-email/resend', {}, accessToken).expect(202);

        expect(send).toHaveBeenCalled();
        expect(queues.mail.failed().at(-1)).toMatchObject({
          name: 'verify-email',
          data: { template: 'verify-email', to: user.email },
          failedReason: 'SMTP connection refused',
        });
      });
    });

    it('requires a signed-in user to resend', async () => {
      await post('/auth/verify-email/resend').expect(401);
    });
  });

  describe('password reset', () => {
    it('sets a new password and signs out every session', async () => {
      const user = await newUser();
      const before = await signIn(user.email, user.password);
      mailbox.clear();

      await post('/auth/forgot-password', { email: user.email }).expect(202);
      const token = await tokenFrom(user.email, '/reset-password');
      await post('/auth/reset-password', {
        token,
        password: 'new-secret-456',
      }).expect(204);

      await post('/auth/sign-in', {
        email: user.email,
        password: user.password,
      }).expect(401);
      await signIn(user.email, 'new-secret-456');
      await me(before.accessToken).expect(401);
      await post('/auth/refresh', {
        refreshToken: before.refreshToken,
      }).expect(401);
      const after = await signIn(user.email, 'new-secret-456');
      expect((await me(after.accessToken)).body.verified).toBe(true);

      await post('/auth/reset-password', {
        token,
        password: 'other-secret-789',
      }).expect(400);
    });

    it('answers an unknown email the same way, and sends nothing', async () => {
      mailbox.clear();

      await post('/auth/forgot-password', {
        email: 'nobody@example.com',
      }).expect(202);
      await new Promise((resolve) => setTimeout(resolve, 50));

      mailbox.assertNotSent({ to: 'nobody@example.com' });
    });

    it('rejects a short new password', async () => {
      await post('/auth/reset-password', {
        token: 'any',
        password: 'short',
      }).expect(400);
    });
  });

  describe('POST /auth/change-password', () => {
    it('returns new tokens and signs out the other sessions', async () => {
      const user = await newUser();
      const other = await signIn(user.email, user.password);
      const current = await signIn(user.email, user.password);

      const res = await post(
        '/auth/change-password',
        { currentPassword: user.password, newPassword: 'new-secret-456' },
        current.accessToken,
      ).expect(200);

      await me(res.body.accessToken).expect(200);
      await post('/auth/refresh', {
        refreshToken: res.body.refreshToken,
      }).expect(200);
      await me(current.accessToken).expect(401);
      await me(other.accessToken).expect(401);
      await post('/auth/refresh', {
        refreshToken: other.refreshToken,
      }).expect(401);
      await signIn(user.email, 'new-secret-456');
    });

    it('refuses a wrong current password with 403', async () => {
      const user = await newUser();
      const { accessToken } = await signIn(user.email, user.password);

      const res = await post(
        '/auth/change-password',
        { currentPassword: 'wrong-password', newPassword: 'new-secret-456' },
        accessToken,
      ).expect(403);
      // Same answer as POST /auth/change-email (email-change-invitations S2).
      expect(res.body).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Current password is incorrect',
        code: 'invalid_current_password',
      });
      await me(accessToken).expect(200);
    });

    it('requires a signed-in user', async () => {
      await post('/auth/change-password', {
        currentPassword: 'secret-123',
        newPassword: 'new-secret-456',
      }).expect(401);
    });
  });

  describe('a deleted user', () => {
    it('can no longer use their access token', async () => {
      const user = await newUser();
      const { accessToken } = await signIn(user.email, user.password);
      await me(accessToken).expect(200);

      await db.delete(users).where(eq(users.email, user.email));

      await me(accessToken).expect(401);
    });
  });

  describe('POST /auth/sign-out-all', () => {
    it('stops every access and refresh token at once', async () => {
      const user = await newUser();
      const phone = await signIn(user.email, user.password);
      const laptop = await signIn(user.email, user.password);

      await post('/auth/sign-out-all', {}, phone.accessToken).expect(204);

      await me(phone.accessToken).expect(401);
      await me(laptop.accessToken).expect(401);
      await post('/auth/refresh', {
        refreshToken: laptop.refreshToken,
      }).expect(401);
      await me((await signIn(user.email, user.password)).accessToken).expect(
        200,
      );
    });
  });
});
