import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { and, count, eq } from 'drizzle-orm';
import type { App } from 'supertest/types.js';
import { InvitationService } from '#/modules/invitation/invitation.service';
import {
  companies,
  invitations,
  memberships,
  roles,
  users,
} from '#/schema';
import { e2eHelpers, type TestApp } from './support/e2e-helpers.js';
import {
  REFRESH_COOKIE_ATTRIBUTES,
  refreshCookieOf,
} from './support/refresh-cookie.js';
import { createTestApp } from './support/test-app.js';

// companies S8: invitations, and the first Admin of a company the platform
// admin creates for someone (S6).
describe('Invitations (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let queues: TestApp['queues'];
  let close: () => Promise<void>;
  // Numbers the emails and company names of this spec.
  let seq = 0;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({
    app,
    db,
  }));

  beforeAll(async () => {
    ({ app, db, mailbox, queues, close } = await createTestApp());
  });

  afterAll(() => close());

  // The token from the latest invitation email to `to`.
  const invitationToken = (to: string) => {
    const mail = mailbox.filter({ to }).at(-1);
    if (!mail) throw new Error(`No email to ${to}`);
    return mail.link('/accept-invitation').searchParams.get('token')!;
  };

  const accept = (body: object, bearer?: string) => {
    const req = http().post('/invitations/accept');
    return (bearer ? req.set('Authorization', `Bearer ${bearer}`) : req).send(
      body,
    );
  };

  const createFor = async (adminEmail: string) => {
    const admin = await platformAdmin();
    const { body } = await http()
      .post('/companies')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ name: `Client ${++seq}`, adminEmail })
      .expect(201);
    return { admin, companyId: body.id as string };
  };

  const INVALID = {
    statusCode: 400,
    error: 'Bad Request',
    message: 'Invalid or expired invitation',
    code: 'invalid_invitation',
  };

  it('creates the company for someone else: Admin role, invitation, and the platform admin is not a member', async () => {
    const email = `new_${++seq}@example.com`;
    const { admin, companyId } = await createFor(email);

    const [adminRole] = await db
      .select()
      .from(roles)
      .where(eq(roles.companyId, companyId));
    expect(adminRole).toMatchObject({ name: 'Admin', isSystem: true });
    const members = await db
      .select()
      .from(memberships)
      .where(eq(memberships.companyId, companyId));
    expect(members).toEqual([]);
    const [invitation] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.companyId, companyId));
    expect(invitation).toMatchObject({
      email,
      invitedBy: admin.id,
      acceptedAt: null,
      roleIds: [adminRole.id],
    });
    // Only the hash is stored, and the email carries the token.
    const token = invitationToken(email);
    expect(invitation.tokenHash).not.toContain(token);
    expect(invitation.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const hours =
      (invitation.expiresAt.getTime() - invitation.createdAt.getTime()) /
      3_600_000;
    expect(hours).toBeCloseTo(72, 1);
  });

  it('accepts as a new account: tokens, verified, Admin membership, no personal company', async () => {
    const email = `fresh.person+${++seq}@example.com`;
    const { companyId } = await createFor(email);
    const token = invitationToken(email);

    const res = await accept({ token, password: 'secret-123' }).expect(200);
    const { body } = res;

    // frontend-readiness T4: the refresh token goes to the cookie.
    expect(body).toEqual({
      companyId,
      accessToken: expect.any(String),
      expiresIn: 900,
    });
    const cookie = refreshCookieOf(res)!;
    expect(cookie.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
    await http()
      .post('/auth/refresh')
      .set('Cookie', `refresh_token=${encodeURIComponent(cookie.value)}`)
      .expect(200);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .set('X-Company-Id', companyId)
      .expect(200);
    expect(me.body).toMatchObject({
      email,
      verified: true,
      username: expect.stringMatching(/^fresh_person_\d+$/),
      roles: [{ name: 'Admin' }],
    });
    const mine = await http()
      .get('/companies/mine')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .expect(200);
    expect(mine.body).toEqual([
      expect.objectContaining({ id: companyId, isAdmin: true }),
    ]);
    // frontend-readiness T6: the invitation created the account, so it
    // belongs to this company.
    expect(
      await db
        .select({ status: memberships.status, bound: memberships.bound })
        .from(memberships)
        .where(eq(memberships.userId, me.body.id)),
    ).toEqual([{ status: 'active', bound: true }]);
    const [{ n }] = await db
      .select({ n: count() })
      .from(companies)
      .where(eq(companies.createdBy, me.body.id));
    expect(n).toBe(0);
    // The password works for sign-in.
    await http()
      .post('/auth/sign-in')
      .send({ email, password: 'secret-123' })
      .expect(200);
  });

  it('with X-Auth-Transport: body returns the refresh token in the body and sets no cookie', async () => {
    const email = `body.client+${++seq}@example.com`;
    const { companyId } = await createFor(email);

    const res = await accept({
      token: invitationToken(email),
      password: 'secret-123',
    })
      .set('X-Auth-Transport', 'body')
      .expect(200);

    expect(res.body).toEqual({
      companyId,
      accessToken: expect.any(String),
      expiresIn: 900,
      refreshToken: expect.any(String),
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    await http()
      .post('/auth/refresh')
      .set('X-Auth-Transport', 'body')
      .send({ refreshToken: res.body.refreshToken })
      .expect(200);
  });

  // frontend-readiness L19 (T4 advisory R1-001): login CSRF.
  describe('from an Origin outside CORS_ORIGINS', () => {
    const pendingInvitation = async (companyId: string) =>
      (
        await db
          .select({ acceptedAt: invitations.acceptedAt })
          .from(invitations)
          .where(eq(invitations.companyId, companyId))
      )[0];

    it('answers 403 origin_not_allowed, changing nothing: the invitation stays pending and usable', async () => {
      const email = `cross.site+${++seq}@example.com`;
      const { companyId } = await createFor(email);
      const token = invitationToken(email);
      const before = await rows();

      const res = await accept({ token, password: 'secret-123' })
        .set('Origin', 'http://evil.test')
        .expect(403);

      expect(res.body).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Origin not allowed to use the refresh_token cookie',
        code: 'origin_not_allowed',
      });
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await rows()).toEqual(before);
      expect(await pendingInvitation(companyId)).toEqual({ acceptedAt: null });
      await accept({ token, password: 'secret-123' })
        .set('Origin', 'http://front.test')
        .expect(200);
    });

    it('with X-Auth-Transport: body accepts, returning the refresh token in the body', async () => {
      const email = `cross.body+${++seq}@example.com`;
      const { companyId } = await createFor(email);

      const res = await accept({
        token: invitationToken(email),
        password: 'secret-123',
      })
        .set('Origin', 'http://evil.test')
        .set('X-Auth-Transport', 'body')
        .expect(200);

      expect(res.body).toEqual({
        companyId,
        accessToken: expect.any(String),
        expiresIn: 900,
        refreshToken: expect.any(String),
      });
      expect(res.headers['set-cookie']).toBeUndefined();
    });
  });

  it('sets the cookie from an Origin in CORS_ORIGINS', async () => {
    const email = `allowed.site+${++seq}@example.com`;
    await createFor(email);

    const res = await accept({
      token: invitationToken(email),
      password: 'secret-123',
    })
      .set('Origin', 'http://admin.test')
      .expect(200);

    expect(refreshCookieOf(res)!.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
  });

  it('sets no cookie when it refuses the invitation', async () => {
    const res = await accept({
      token: 'x'.repeat(43),
      password: 'secret-123',
    }).expect(400);

    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('takes a chosen username, and suffixes a derived one that is taken', async () => {
    const chosen = `chosen_${++seq}@example.com`;
    await createFor(chosen);
    const first = await accept({
      token: invitationToken(chosen),
      password: 'secret-123',
      username: 'Picked_Name',
    }).expect(200);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${first.body.accessToken}`)
      .expect(200);
    expect(me.body.username).toBe('picked_name');

    // "taken" exists already, so the derived username is taken_2.
    await signUp('taken');
    const email = 'taken@other.example.com';
    await createFor(email);
    const second = await accept({
      token: invitationToken(email),
      password: 'secret-123',
    }).expect(200);
    const me2 = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${second.body.accessToken}`)
      .expect(200);
    expect(me2.body.username).toBe('taken_2');
  });

  it('answers 409 username_taken for a chosen username in use, leaving the invitation usable', async () => {
    const existing = await signUp();
    const email = `someone_${++seq}@example.com`;
    await createFor(email);
    const token = invitationToken(email);
    const before = await rows();

    const { body } = await accept({
      token,
      password: 'secret-123',
      username: existing.email.split('@')[0],
    }).expect(409);

    expect(body.code).toBe('username_taken');
    expect(await rows()).toEqual(before);
    await accept({ token, password: 'secret-123' }).expect(200);
  });

  it('requires a password for a new account (400 password_required), changing nothing', async () => {
    const email = `nopass_${++seq}@example.com`;
    await createFor(email);
    const token = invitationToken(email);
    const before = await rows();

    const { body } = await accept({ token }).expect(400);
    expect(body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'A password is required to create the account',
      code: 'password_required',
    });
    await accept({ token, password: 'short' }).expect(400);
    expect(await rows()).toEqual(before);
  });

  it('accepts for an existing account only when signed in as that email, without changing the password', async () => {
    const invitee = await signUp();
    const stranger = await signUp();
    const { companyId } = await createFor(invitee.email);
    const token = invitationToken(invitee.email);
    const [pending] = await db
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, invitee.id),
        ),
      );
    expect(pending.status).toBe('invited');
    const before = await rows();

    const anonymous = await accept({ token, password: 'other-pass' }).expect(
      401,
    );
    expect(anonymous.body).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Sign in as the invited email to accept this invitation',
      code: 'sign_in_required',
    });
    const wrong = await accept({ token }, stranger.token).expect(403);
    expect(wrong.body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'This invitation is for another email',
      code: 'invitation_email_mismatch',
    });
    expect(await rows()).toEqual(before);

    const res = await accept(
      { token, password: 'ignored-pass' },
      invitee.token,
    ).expect(200);
    expect(res.body).toEqual({
      companyId,
      accessToken: expect.any(String),
      expiresIn: 900,
    });
    expect(refreshCookieOf(res)!.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${invitee.token}`)
      .set('X-Company-Id', companyId)
      .expect(200);
    expect(me.body.roles).toEqual([expect.objectContaining({ name: 'Admin' })]);
    // frontend-readiness T6: an existing account is bound to no company.
    expect(
      (
        await db
          .select({ bound: memberships.bound })
          .from(memberships)
          .where(eq(memberships.userId, invitee.id))
      ).map((row) => row.bound),
    ).toEqual([false, false]);
    await http()
      .post('/auth/sign-in')
      .send({ email: invitee.email, password: 'secret-123' })
      .expect(200);
    await http()
      .post('/auth/sign-in')
      .send({ email: invitee.email, password: 'ignored-pass' })
      .expect(401);
  });

  it('answers an unknown, used, expired or superseded token with the same 400', async () => {
    const email = `cases_${++seq}@example.com`;
    const { companyId, admin } = await createFor(email);
    const superseded = invitationToken(email);
    const invite = app.get(InvitationService);

    // Resending invalidates the previous invitation.
    const [adminRole] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.companyId, companyId));
    await invite.invite(companyId, email, admin.id, [adminRole.id]);
    const current = invitationToken(email);
    expect(current).not.toBe(superseded);
    const used = current;
    await accept({ token: used, password: 'secret-123' }).expect(200);

    const expiredEmail = `expired_${++seq}@example.com`;
    await invite.invite(companyId, expiredEmail, admin.id);
    const expired = invitationToken(expiredEmail);
    await db
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitations.email, expiredEmail));

    const before = await rows();
    const texts: string[] = [];
    for (const token of ['x'.repeat(43), used, expired, superseded]) {
      const res = await accept({ token, password: 'secret-123' }).expect(400);
      texts.push(res.text);
    }
    expect(new Set(texts).size).toBe(1);
    expect(JSON.parse(texts[0])).toEqual(INVALID);
    expect(await rows()).toEqual(before);
  });

  it('answers 400 invalid_invitation once the company is deactivated', async () => {
    const email = `closed_${++seq}@example.com`;
    const { companyId } = await createFor(email);
    await db
      .update(companies)
      .set({ active: false })
      .where(eq(companies.id, companyId));

    const { body } = await accept({
      token: invitationToken(email),
      password: 'secret-123',
    }).expect(400);
    expect(body).toEqual(INVALID);
  });

  it('answers 400 invalid_invitation when the membership was disabled since, leaving it disabled and the invitation unused', async () => {
    const invitee = await signUp();
    const { companyId } = await createFor(invitee.email);
    const token = invitationToken(invitee.email);
    await db
      .update(memberships)
      .set({ status: 'disabled' })
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, invitee.id),
        ),
      );
    const before = await rows();

    const { body } = await accept({ token }, invitee.token).expect(400);

    expect(body).toEqual(INVALID);
    expect(await rows()).toEqual(before);
    const [membership] = await db
      .select({ status: memberships.status })
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, invitee.id),
        ),
      );
    expect(membership.status).toBe('disabled');
    const [invitation] = await db
      .select({ acceptedAt: invitations.acceptedAt })
      .from(invitations)
      .where(eq(invitations.companyId, companyId));
    // The claim rolled back with the transaction.
    expect(invitation.acceptedAt).toBeNull();
  });

  it('accepts a token once under concurrent requests', async () => {
    const email = `race_${++seq}@example.com`;
    await createFor(email);
    const token = invitationToken(email);

    const results = await Promise.all(
      [1, 2, 3].map(() => accept({ token, password: 'secret-123' })),
    );

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400, 400]);
    const created = await db.select().from(users).where(eq(users.email, email));
    expect(created).toHaveLength(1);
  });

  it('invites with the given roles and re-invites an existing member only once', async () => {
    const owner = await signUp();
    const companyId = (
      await http()
        .get('/companies/mine')
        .set('Authorization', `Bearer ${owner.token}`)
        .expect(200)
    ).body[0].id as string;
    const [viewer] = await db
      .insert(roles)
      .values({ companyId, name: 'viewer' })
      .returning({ id: roles.id });
    const invitee = await signUp();
    const invite = app.get(InvitationService);

    await invite.invite(companyId, invitee.email, owner.id, [viewer.id]);
    await invite.invite(companyId, invitee.email, owner.id, [viewer.id]);
    const pending = await db
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.companyId, companyId),
          eq(invitations.email, invitee.email),
        ),
      );
    expect(pending).toHaveLength(1);
    expect(
      mailbox
        .filter({ to: invitee.email })
        .filter((mail) => mail.subject.startsWith('You are invited')),
    ).toHaveLength(2);

    await accept({ token: invitationToken(invitee.email) }, invitee.token)
      .expect(200);
    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${invitee.token}`)
      .set('X-Company-Id', companyId)
      .expect(200);
    expect(me.body.roles).toEqual([{ id: viewer.id, name: 'viewer' }]);

    // Already an active member: refused, nothing queued.
    await expect(
      invite.invite(companyId, invitee.email, owner.id),
    ).rejects.toMatchObject({ response: { code: 'already_member' } });
  });

  it('refuses roles of another company', async () => {
    const owner = await signUp();
    const other = await signUp();
    const mine = (
      await http()
        .get('/companies/mine')
        .set('Authorization', `Bearer ${owner.token}`)
    ).body[0].id as string;
    const theirs = (
      await http()
        .get('/companies/mine')
        .set('Authorization', `Bearer ${other.token}`)
    ).body[0].id as string;
    const [foreignRole] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.companyId, theirs));
    const before = await rows();

    await expect(
      app
        .get(InvitationService)
        .invite(mine, `x_${++seq}@example.com`, owner.id, [foreignRole.id]),
    ).rejects.toMatchObject({ response: { code: 'invalid_roles' } });
    expect(await rows()).toEqual(before);
  });

  it('refuses, in the database, a second pending invitation for the same company and email', async () => {
    const email = `unique_${++seq}@example.com`;
    const { companyId } = await createFor(email);
    const before = await rows();

    await expect(
      db.insert(invitations).values({
        companyId,
        email,
        tokenHash: 'f'.repeat(64),
        expiresAt: new Date(Date.now() + 3_600_000),
      }),
    ).rejects.toThrow();
    expect(await rows()).toEqual(before);

    // Once the pending one is accepted, a new invitation is allowed.
    await db
      .update(invitations)
      .set({ acceptedAt: new Date() })
      .where(eq(invitations.companyId, companyId));
    await db.insert(invitations).values({
      companyId,
      email,
      tokenHash: 'e'.repeat(64),
      expiresAt: new Date(Date.now() + 3_600_000),
    });
  });

  it('keeps one pending invitation when the same email is invited concurrently, and only the latest token works', async () => {
    const email = `twice_${++seq}@example.com`;
    const { companyId, admin } = await createFor(email);
    const first = invitationToken(email);
    const invite = app.get(InvitationService);

    await Promise.all([
      invite.invite(companyId, email, admin.id),
      invite.invite(companyId, email, admin.id),
    ]);

    const pending = await db
      .select()
      .from(invitations)
      .where(
        and(eq(invitations.companyId, companyId), eq(invitations.email, email)),
      );
    expect(pending).toHaveLength(1);
    const tokens = mailbox
      .filter({ to: email })
      .map((mail) =>
        mail.link('/accept-invitation').searchParams.get('token')!,
      );
    expect(tokens).toHaveLength(3);
    expect(new Set(tokens).size).toBe(3);

    // Every older token, the first included, is invalid.
    const results = [];
    for (const token of tokens) {
      results.push(
        (await accept({ token, password: 'secret-123' })).status,
      );
    }
    expect(results.filter((status) => status === 200)).toHaveLength(1);
    expect(
      (await accept({ token: first, password: 'secret-123' })).body,
    ).toEqual(INVALID);
  });

  it('answers 401 sign_in_required to a valid token for an existing account without its session, changing nothing', async () => {
    const invitee = await signUp();
    await createFor(invitee.email);
    const token = invitationToken(invitee.email);
    const before = await rows();
    const [{ password: storedHash }] = await db
      .select({ password: users.password })
      .from(users)
      .where(eq(users.id, invitee.id));

    const { body } = await accept({
      token,
      password: 'attacker-pass',
      username: `attacker_${++seq}`,
    }).expect(401);

    expect(body).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Sign in as the invited email to accept this invitation',
      code: 'sign_in_required',
    });
    expect(await rows()).toEqual(before);
    const [after] = await db
      .select({ password: users.password })
      .from(users)
      .where(eq(users.id, invitee.id));
    expect(after.password).toBe(storedHash);
    await http()
      .post('/auth/sign-in')
      .send({ email: invitee.email, password: 'attacker-pass' })
      .expect(401);
    await http()
      .post('/auth/sign-in')
      .send({ email: invitee.email, password: 'secret-123' })
      .expect(200);
    // The invitation is still usable by its owner.
    await accept({ token }, invitee.token).expect(200);
  });

  it('creates the invited account when accepted while signed in as someone else, who gets no membership', async () => {
    const signedIn = await signUp();
    const email = `other_${++seq}@example.com`;
    const { companyId } = await createFor(email);

    const { body } = await accept(
      { token: invitationToken(email), password: 'secret-123' },
      signedIn.token,
    ).expect(200);

    const me = await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .expect(200);
    expect(me.body.email).toBe(email);
    expect(me.body.id).not.toBe(signedIn.id);
    const theirs = await db
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, companyId),
          eq(memberships.userId, signedIn.id),
        ),
      );
    expect(theirs).toEqual([]);
    await http()
      .get('/auth/me')
      .set('Authorization', `Bearer ${signedIn.token}`)
      .set('X-Company-Id', companyId)
      .expect(403);
  });

  it('queues the email once per invitation, with a job id free of the token', async () => {
    const email = `jobid_${++seq}@example.com`;
    await createFor(email);
    const token = invitationToken(email);

    const jobs = queues.mail.jobs.filter(
      (job) => (job.data as { to: string }).to === email,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toMatch(/^invitation-[0-9a-f]{32}$/);
    expect(jobs[0].id).not.toContain(token);
  });
});
