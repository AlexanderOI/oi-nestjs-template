import { Logger } from '@nestjs/common';
import { and, count, eq } from 'drizzle-orm';
import { DrizzleEmailTokenStore } from '#/modules/auth/stores/drizzle-email-token.store';
import { emailTokens, invitations, refreshTokens, users } from '#/schema';
import { e2eHelpers, PASSWORD, type TestApp } from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

// email-change-invitations S2: the signed-in user changes their own email
// with their password and a link sent to the new address.
describe('Email change (e2e)', () => {
  let t: TestApp;
  const { http, signUp, rows } = e2eHelpers(() => t);

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(() => t.close());

  afterEach(() => vi.restoreAllMocks());

  const INVALID = {
    statusCode: 400,
    error: 'Bad Request',
    message: 'Invalid or expired email change link',
    code: 'invalid_email_change',
  };

  // These clients keep the refresh token themselves (no cookie).
  const post = (path: string, body: object, token?: string) => {
    const req = http().post(path).set('X-Auth-Transport', 'body').send(body);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const me = (token: string) =>
    http().get('/auth/me').set('Authorization', `Bearer ${token}`);
  const signIn = async (email: string, password = PASSWORD) =>
    (await post('/auth/sign-in', { email, password }).expect(200)).body as {
      accessToken: string;
      refreshToken: string;
    };
  const request = (
    token: string,
    newEmail: string,
    currentPassword = PASSWORD,
  ) => post('/auth/change-email', { newEmail, currentPassword }, token);
  const confirm = (token: string, linkToken: string) =>
    post('/auth/change-email/confirm', { token: linkToken }, token);
  const linkTo = (to: string) => {
    const link = t.mailbox.assertSent({ to }).link('/change-email');
    expect(link.origin).toBe('http://app.test');
    return link.searchParams.get('token')!;
  };
  const emailOf = async (id: string) =>
    (
      await t.db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, id))
    )[0].email;
  const pendingChanges = async (userId?: string) =>
    (
      await t.db
        .select({ n: count() })
        .from(emailTokens)
        .where(
          and(
            eq(emailTokens.purpose, 'email-change'),
            userId ? eq(emailTokens.userId, userId) : undefined,
          ),
        )
    )[0].n;

  // Every table a refused request could touch: it must leave them unchanged.
  const snapshot = async () => ({
    ...(await rows()),
    emailTokens: (await t.db.select({ n: count() }).from(emailTokens))[0].n,
    refreshTokens: (await t.db.select({ n: count() }).from(refreshTokens))[0].n,
  });

  describe('POST /auth/change-email + /confirm', () => {
    it('changes the email, verifies it, notifies the old address and ends the other sessions', async () => {
      const ana = await signUp();
      const other = await signIn(ana.email);
      const current = await signIn(ana.email);
      t.mailbox.clear();

      // Normalized like sign-up.
      await request(current.accessToken, '  Ana.New@Example.COM ').expect(202);
      const linkToken = linkTo('ana.new@example.com');
      t.mailbox.assertNotSent({ to: ana.email });
      // The job id never carries the token.
      expect(t.queues.mail.jobs.at(-1)!.id).not.toContain(linkToken);

      const res = await confirm(current.accessToken, linkToken).expect(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'accessToken',
        'expiresIn',
        'refreshToken',
      ]);

      expect((await me(res.body.accessToken).expect(200)).body).toMatchObject({
        email: 'ana.new@example.com',
        verified: true,
      });
      await me(current.accessToken).expect(401);
      await me(other.accessToken).expect(401);
      await post('/auth/refresh', { refreshToken: other.refreshToken }).expect(
        401,
      );
      await post('/auth/refresh', {
        refreshToken: current.refreshToken,
      }).expect(401);
      await post('/auth/refresh', {
        refreshToken: res.body.refreshToken,
      }).expect(200);

      // The old address hears about it, with no link and no token.
      const notice = t.mailbox.assertSent({ to: ana.email });
      expect(notice.links).toEqual([]);
      expect(notice.raw).not.toContain(linkToken);
      expect(notice.html).toContain('ana.new@example.com');

      await signIn('ana.new@example.com');
      await post('/auth/sign-in', {
        email: ana.email,
        password: PASSWORD,
      }).expect(401);
      expect(await pendingChanges(ana.id)).toBe(0);

      // Single use.
      const again = await signIn('ana.new@example.com');
      expect(
        (await confirm(again.accessToken, linkToken).expect(400)).body,
      ).toEqual(INVALID);
    });

    it('requires a signed-in user on both routes', async () => {
      await post('/auth/change-email', {
        newEmail: 'x@example.com',
        currentPassword: PASSWORD,
      }).expect(401);
      await post('/auth/change-email/confirm', {
        token: 'a'.repeat(43),
      }).expect(401);
    });
  });

  describe('request', () => {
    it('refuses a wrong password with 403 invalid_current_password; nothing stored or sent', async () => {
      const ana = await signUp();
      t.mailbox.clear();
      const before = await pendingChanges();
      const tables = await snapshot();

      const res = await request(
        ana.token,
        'fresh-1@example.com',
        'wrong-password',
      ).expect(403);
      expect(await snapshot()).toEqual(tables);

      expect(res.body).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Current password is incorrect',
        code: 'invalid_current_password',
      });
      expect(await pendingChanges()).toBe(before);
      expect(t.mailbox.mails).toHaveLength(0);
      await me(ana.token).expect(200);
    });

    it('refuses the current email with 400 same_email; nothing stored or sent', async () => {
      const ana = await signUp();
      t.mailbox.clear();
      const before = await pendingChanges();
      const tables = await snapshot();

      const res = await request(
        ana.token,
        ` ${ana.email.toUpperCase()} `,
      ).expect(400);
      expect(await snapshot()).toEqual(tables);

      expect(res.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'The new email is your current email',
        code: 'same_email',
      });
      expect(await pendingChanges()).toBe(before);
      expect(t.mailbox.mails).toHaveLength(0);
    });

    it.each([
      [
        'an invalid email',
        { newEmail: 'not-an-email', currentPassword: PASSWORD },
      ],
      ['a missing password', { newEmail: 'ok@example.com' }],
    ])('rejects %s with 400', async (_case, body) => {
      const ana = await signUp();
      await post('/auth/change-email', body, ana.token).expect(400);
      expect(await pendingChanges(ana.id)).toBe(0);
    });

    it('answers a taken address exactly like a free one, and sends nothing to it', async () => {
      const ana = await signUp();
      const bea = await signUp();
      t.mailbox.clear();
      const account = (id: string) =>
        t.db
          .select({
            email: users.email,
            password: users.password,
            tokenVersion: users.tokenVersion,
          })
          .from(users)
          .where(eq(users.id, id));
      const victim = await account(bea.id);

      const taken = await request(ana.token, bea.email).expect(202);
      const free = await request(ana.token, 'free-address@example.com').expect(
        202,
      );

      expect({ body: taken.body, text: taken.text }).toEqual({
        body: free.body,
        text: free.text,
      });
      t.mailbox.assertNotSent({ to: bea.email });
      t.mailbox.assertSent({ to: 'free-address@example.com' });
      // The victim's account is untouched and their session keeps working.
      expect(await account(bea.id)).toEqual(victim);
      await me(bea.token).expect(200);
      expect(await emailOf(ana.id)).toBe(ana.email);
    });

    it('replaces the pending change: the previous link stops working', async () => {
      const ana = await signUp();
      t.mailbox.clear();

      await request(ana.token, 'first-choice@example.com').expect(202);
      const first = linkTo('first-choice@example.com');
      await request(ana.token, 'second-choice@example.com').expect(202);
      const second = linkTo('second-choice@example.com');
      expect(await pendingChanges(ana.id)).toBe(1);

      expect((await confirm(ana.token, first).expect(400)).body).toEqual(
        INVALID,
      );
      await confirm(ana.token, second).expect(200);
      expect(await emailOf(ana.id)).toBe('second-choice@example.com');
    });
  });

  describe('a pending link', () => {
    // A change asked before the password changed or every session ended must
    // not survive it: whoever asked may no longer own the account.
    it.each([
      [
        'a password change',
        (token: string) =>
          post(
            '/auth/change-password',
            { currentPassword: PASSWORD, newPassword: 'changed-456' },
            token,
          ).expect(200),
        'changed-456',
      ],
      [
        'sign-out-all',
        (token: string) => post('/auth/sign-out-all', {}, token).expect(204),
        PASSWORD,
      ],
    ])('stops working after %s', async (_case, endSessions, password) => {
      const ana = await signUp();
      t.mailbox.clear();
      const target = `after-${ana.username}@example.com`;
      await request(ana.token, target).expect(202);
      const linkToken = linkTo(target);

      await endSessions(ana.token);
      const again = await signIn(ana.email, password);

      expect(
        (await confirm(again.accessToken, linkToken).expect(400)).body,
      ).toEqual(INVALID);
      expect(await pendingChanges(ana.id)).toBe(0);
      expect(await emailOf(ana.id)).toBe(ana.email);
    });
  });

  describe('links of other purposes', () => {
    const mailTo = (to: string, subject: string, path: string) =>
      vi
        .waitFor(() => t.mailbox.assertSent({ to, subject }))
        .then((mail) => mail.link(path).searchParams.get('token')!);

    // The old inbox cannot take the account back once the change is confirmed.
    it('stops the reset and verification links sent to the old address', async () => {
      const ana = await signUp();
      const verifyToken = await mailTo(
        ana.email,
        'Verify your email',
        '/verify-email',
      );
      await post('/auth/forgot-password', { email: ana.email }).expect(202);
      const resetToken = await mailTo(
        ana.email,
        'Reset your password',
        '/reset-password',
      );
      const target = `moved-${ana.username}@example.com`;
      await request(ana.token, target).expect(202);
      await confirm(ana.token, linkTo(target)).expect(200);

      await post('/auth/reset-password', {
        token: resetToken,
        password: 'taken-back-1',
      }).expect(400);
      await post('/auth/verify-email', { token: verifyToken }).expect(400);

      expect(await emailOf(ana.id)).toBe(target);
      await signIn(target);
      await post('/auth/sign-in', {
        email: target,
        password: 'taken-back-1',
      }).expect(401);
    });

    it('are not interchangeable with an email change link', async () => {
      const ana = await signUp();
      t.mailbox.clear();
      await post('/auth/forgot-password', { email: ana.email }).expect(202);
      const resetToken = await mailTo(
        ana.email,
        'Reset your password',
        '/reset-password',
      );
      const target = `swap-${ana.username}@example.com`;
      await request(ana.token, target).expect(202);
      const changeToken = linkTo(target);
      const tables = await snapshot();

      expect(
        (
          await post('/auth/reset-password', {
            token: changeToken,
            password: 'swapped-123',
          }).expect(400)
        ).body.message,
      ).toBe('Invalid or expired reset link');
      expect(
        (await post('/auth/verify-email', { token: changeToken }).expect(400))
          .body.message,
      ).toBe('Invalid or expired verification link');
      expect((await confirm(ana.token, resetToken).expect(400)).body).toEqual(
        INVALID,
      );

      // Same email_tokens count: neither link was spent by the wrong route.
      expect(await snapshot()).toEqual(tables);
      expect(await emailOf(ana.id)).toBe(ana.email);
      await me(ana.token).expect(200);
      await confirm(ana.token, changeToken).expect(200);
    });
  });

  describe('concurrent requests', () => {
    it('leave exactly one pending link, and only the latest confirms', async () => {
      const ana = await signUp();
      t.mailbox.clear();
      // The first save waits, so the second request runs while the first is
      // between replacing the old link and storing its own.
      const store = t.app.get(DrizzleEmailTokenStore);
      const save = store.saveEmailToken.bind(store);
      let calls = 0;
      vi.spyOn(store, 'saveEmailToken').mockImplementation(async (...args) => {
        if (calls++ === 0) await new Promise((r) => setTimeout(r, 100));
        return save(...args);
      });

      await Promise.all([
        request(ana.token, 'race-a@example.com').expect(202),
        request(ana.token, 'race-b@example.com').expect(202),
      ]);

      expect(await pendingChanges(ana.id)).toBe(1);
      const [pending] = await t.db
        .select({ email: emailTokens.email })
        .from(emailTokens)
        .where(
          and(
            eq(emailTokens.userId, ana.id),
            eq(emailTokens.purpose, 'email-change'),
          ),
        );
      const loser =
        pending.email === 'race-a@example.com'
          ? 'race-b@example.com'
          : 'race-a@example.com';
      expect(
        (await confirm(ana.token, linkTo(loser)).expect(400)).body,
      ).toEqual(INVALID);
      await confirm(ana.token, linkTo(pending.email)).expect(200);
      expect(await emailOf(ana.id)).toBe(pending.email);
    });
  });

  describe('confirm', () => {
    it.each([
      ['an unknown token', 'b'.repeat(43)],
      ['a malformed token', 'not-a-token'],
    ])('refuses %s with the same 400', async (_case, linkToken) => {
      const ana = await signUp();
      expect((await confirm(ana.token, linkToken).expect(400)).body).toEqual(
        INVALID,
      );
    });

    it('refuses an expired link with the same 400, and changes nothing', async () => {
      const ana = await signUp();
      t.mailbox.clear();
      await request(ana.token, 'late@example.com').expect(202);
      const linkToken = linkTo('late@example.com');
      await t.db
        .update(emailTokens)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(emailTokens.userId, ana.id));

      expect((await confirm(ana.token, linkToken).expect(400)).body).toEqual(
        INVALID,
      );
      expect(await emailOf(ana.id)).toBe(ana.email);
      await me(ana.token).expect(200);
    });

    it("refuses another account's link with the same 400; the owner can still use it", async () => {
      const ana = await signUp();
      const bea = await signUp();
      t.mailbox.clear();
      await request(ana.token, 'ana-moved@example.com').expect(202);
      const linkToken = linkTo('ana-moved@example.com');
      const tables = await snapshot();

      expect((await confirm(bea.token, linkToken).expect(400)).body).toEqual(
        INVALID,
      );
      expect(await snapshot()).toEqual(tables);
      expect(await emailOf(bea.id)).toBe(bea.email);
      expect(await emailOf(ana.id)).toBe(ana.email);
      await me(bea.token).expect(200);
      await me(ana.token).expect(200);
      t.mailbox.assertNotSent({ to: ana.email });

      await confirm(ana.token, linkToken).expect(200);
      expect(await emailOf(ana.id)).toBe('ana-moved@example.com');
    });

    it('answers 409 email_taken when the address was taken since the request; nothing changes and the link keeps working', async () => {
      const ana = await signUp();
      t.mailbox.clear();
      await request(ana.token, 'race_winner@example.com').expect(202);
      const linkToken = linkTo('race_winner@example.com');
      const winner = await signUp('race_winner');
      t.mailbox.clear();
      const tables = await snapshot();

      const res = await confirm(ana.token, linkToken).expect(409);
      expect(await snapshot()).toEqual(tables);

      expect(res.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'This email is already registered',
        code: 'email_taken',
      });
      expect(await emailOf(ana.id)).toBe(ana.email);
      await me(ana.token).expect(200);
      expect(t.mailbox.mails).toHaveLength(0);
      expect(await pendingChanges(ana.id)).toBe(1);

      // Once the address is free again, the same link works.
      await t.db.delete(users).where(eq(users.id, winner.id));
      await confirm(ana.token, linkToken).expect(200);
      expect(await emailOf(ana.id)).toBe('race_winner@example.com');
    });
  });

  describe('a pending invitation to the new email', () => {
    it('is not accepted by the change: it stays pending and works through POST /invitations/accept', async () => {
      const bea = await signUp();
      const ana = await signUp();
      const [beaCompany] = (
        await http()
          .get('/companies/mine')
          .set('Authorization', `Bearer ${bea.token}`)
          .expect(200)
      ).body as { id: string }[];
      t.mailbox.clear();
      await http()
        .post('/users')
        .set('Authorization', `Bearer ${bea.token}`)
        .set('X-Company-Id', beaCompany.id)
        .send({ email: 'invited-target@example.com', roleIds: [] })
        .expect(201);
      const invitation = t.mailbox
        .assertSent({ to: 'invited-target@example.com' })
        .link('/accept-invitation')
        .searchParams.get('token')!;

      await request(ana.token, 'invited-target@example.com').expect(202);
      const changed = (
        await confirm(ana.token, linkTo('invited-target@example.com')).expect(
          200,
        )
      ).body as { accessToken: string };

      const pending = await t.db
        .select({ acceptedAt: invitations.acceptedAt })
        .from(invitations)
        .where(eq(invitations.email, 'invited-target@example.com'));
      expect(pending).toEqual([{ acceptedAt: null }]);
      const inBea = () =>
        http()
          .get('/auth/me')
          .set('Authorization', `Bearer ${changed.accessToken}`)
          .set('X-Company-Id', beaCompany.id);
      expect((await inBea().expect(403)).body.code).toBe('not_a_member');

      await http()
        .post('/invitations/accept')
        .set('Authorization', `Bearer ${changed.accessToken}`)
        .send({ token: invitation })
        .expect(200);
      await inBea().expect(200);
    });
  });

  describe('when the mail queue fails', () => {
    // Returns the spy on logged errors.
    const queueDown = () => {
      vi.spyOn(t.queues.mail, 'add').mockRejectedValue(
        new Error('Connection is closed.'),
      );
      return vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    };

    it('answers the request 500 so the user retries; a retry replaces the pending link', async () => {
      const ana = await signUp();
      queueDown();

      const res = await request(ana.token, 'retry-me@example.com').expect(500);

      expect(res.body).toEqual({
        statusCode: 500,
        error: 'Internal Server Error',
        message: 'Internal server error',
      });
      expect(await emailOf(ana.id)).toBe(ana.email);
      vi.restoreAllMocks();
      t.mailbox.clear();

      await request(ana.token, 'retry-me@example.com').expect(202);
      expect(await pendingChanges(ana.id)).toBe(1);
      await confirm(ana.token, linkTo('retry-me@example.com')).expect(200);
    });

    it('still confirms when the notice to the old address cannot be queued, and logs it', async () => {
      const ana = await signUp();
      t.mailbox.clear();
      await request(ana.token, 'notice-lost@example.com').expect(202);
      const linkToken = linkTo('notice-lost@example.com');
      const logged = queueDown();

      const res = await confirm(ana.token, linkToken).expect(200);

      expect(await emailOf(ana.id)).toBe('notice-lost@example.com');
      await me(res.body.accessToken).expect(200);
      expect(logged).toHaveBeenCalledWith(
        'Could not queue the email changed notice',
        expect.any(Error),
      );
    });
  });
});
