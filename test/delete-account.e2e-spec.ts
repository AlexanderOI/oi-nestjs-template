import { PasswordHasher } from '@nestjs/authentication';
import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { and, eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  companies,
  emailTokens,
  invitations,
  membershipRoles,
  memberships,
  refreshTokens,
  revokedRefreshTokenFamilies,
  users,
} from '#/schema';
import {
  e2eHelpers,
  PASSWORD,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { CLEARED_COOKIE, refreshCookieOf } from './support/refresh-cookie.js';
import { createTestApp } from './support/test-app.js';

// frontend-readiness S8 (T8, plan L31): DELETE /auth/me { password }.
describe('Deleting your own account (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let storage: TestApp['storage'];
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
  const INVALID_PASSWORD = {
    statusCode: 401,
    error: 'Unauthorized',
    message: 'Password is incorrect',
    code: 'invalid_password',
  };
  const ACCOUNT_BOUND = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'Your account belongs to a company: ask its Admin',
    code: 'account_bound',
  };
  const LAST_ADMIN = {
    statusCode: 409,
    error: 'Conflict',
    message: 'You are the last active Admin of a company with other members: appoint another Admin first',
    code: 'last_admin',
  };
  const PLATFORM_ADMIN = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'The platform admin cannot delete their account',
    code: 'platform_admin',
  };

  beforeAll(async () => {
    ({ app, db, mailbox, storage, close } = await createTestApp());
  });

  afterAll(() => close());

  const as = (req: request.Test, user: { token: string }, companyId?: string) => {
    req.set('Authorization', `Bearer ${user.token}`);
    return companyId ? req.set('X-Company-Id', companyId) : req;
  };

  const deleteAccount = (user: { token: string }, body: object = { password: PASSWORD }) =>
    as(http().delete('/auth/me'), user).send(body);

  const invitationToken = (to: string) => {
    const mail = mailbox.filter({ to }).at(-1);
    if (!mail) throw new Error(`No email to ${to}`);
    return mail.link('/accept-invitation').searchParams.get('token')!;
  };

  const personalCompany = async (user: SignedUpUser) =>
    (await as(http().get('/companies/mine'), user).expect(200)).body[0].id as string;

  const adminRoleOf = async (admin: SignedUpUser, companyId: string) =>
    (await as(http().get('/roles'), admin, companyId).expect(200)).body[0].id as string;

  const join = async (admin: SignedUpUser, companyId: string, user: SignedUpUser, roleIds: string[] = []) => {
    await as(http().post('/users'), admin, companyId).send({ email: user.email, roleIds }).expect(201);
    await as(http().post('/invitations/accept'), user)
      .send({ token: invitationToken(user.email) })
      .expect(200);
  };

  const userRow = async (id: string) =>
    (await db.select().from(users).where(eq(users.id, id)))[0];

  const companyRow = async (id: string) =>
    (await db.select().from(companies).where(eq(companies.id, id)))[0];

  const membershipsOf = (userId: string) =>
    db.select().from(memberships).where(eq(memberships.userId, userId));

  const membershipsIn = (companyId: string) =>
    db.select().from(memberships).where(eq(memberships.companyId, companyId));

  const rolesOf = (userId: string) =>
    db.select().from(membershipRoles).where(eq(membershipRoles.userId, userId));

  const signInWithCookie = async (email: string) => {
    const res = await http().post('/auth/sign-in').send({ email, password: PASSWORD }).expect(200);
    return refreshCookieOf(res)!.value;
  };

  // Every row of every table a deletion could touch, in a stable order.
  const snapshot = async () => {
    const all = async (
      table:
        | typeof users
        | typeof companies
        | typeof memberships
        | typeof membershipRoles
        | typeof invitations
        | typeof emailTokens
        | typeof refreshTokens
        | typeof revokedRefreshTokenFamilies,
    ) =>
      ((await db.select().from(table)) as object[])
        .map((row) => JSON.stringify(row))
        .sort();
    return {
      users: await all(users),
      companies: await all(companies),
      memberships: await all(memberships),
      membershipRoles: await all(membershipRoles),
      invitations: await all(invitations),
      emailTokens: await all(emailTokens),
      refreshTokens: await all(refreshTokens),
      revokedRefreshTokenFamilies: await all(revokedRefreshTokenFamilies),
    };
  };

  const OTHER_ORIGIN = 'https://evil.example';

  it('deletes: 204, clears the cookie, keeps the name, frees email and username, ends every session', async () => {
    const user = await signUp('gone_user');
    const personal = await personalCompany(user);
    await as(http().put('/auth/me/avatar'), user).attach('avatar', PNG, 'me.png').expect(200);
    const avatar = (await userRow(user.id)).avatar;
    expect(storage.public.keys()).toContain(avatar);
    const cookie = await signInWithCookie(user.email);
    const bodyRefresh = (
      await http()
        .post('/auth/sign-in')
        .set('X-Auth-Transport', 'body')
        .send({ email: user.email, password: PASSWORD })
        .expect(200)
    ).body.refreshToken as string;
    await http().post('/auth/forgot-password').send({ email: user.email }).expect(202);
    await vi.waitFor(async () =>
      expect(await db.select().from(emailTokens).where(eq(emailTokens.userId, user.id))).not.toEqual([]),
    );
    const before = await userRow(user.id);

    const res = await deleteAccount(user).expect(204);

    expect(res.body).toEqual({});
    expect(refreshCookieOf(res)).toEqual(CLEARED_COOKIE);
    const after = await userRow(user.id);
    expect(after).toEqual({
      ...before,
      email: `deleted+${user.id}@invalid`,
      username: `deleted-${user.id}`,
      name: 'gone_user',
      avatar: '',
      password: '',
      verified: false,
      tokenVersion: before.tokenVersion + 1,
      deletedAt: expect.any(Date),
    });
    expect(storage.public.keys()).not.toContain(avatar);
    expect(await app.get(PasswordHasher).verify(PASSWORD, after.password)).toBe(false);
    expect(await app.get(PasswordHasher).verify('', after.password)).toBe(false);
    expect(await db.select().from(emailTokens).where(eq(emailTokens.userId, user.id))).toEqual([]);
    expect(await membershipsOf(user.id)).toEqual([]);
    expect(await rolesOf(user.id)).toEqual([]);
    // The personal company had no other active member: deactivated, not deleted.
    expect(await companyRow(personal)).toMatchObject({ active: false, createdBy: user.id });

    expect((await as(http().get('/auth/me'), user).expect(401)).body.statusCode).toBe(401);
    expect(
      (await http().post('/auth/sign-in').send({ email: user.email, password: PASSWORD }).expect(401)).body,
    ).toEqual({ statusCode: 401, error: 'Unauthorized', message: 'Invalid email or password' });
    await http().post('/auth/refresh').set('Cookie', `refresh_token=${cookie}`).expect(401);
    await http().post('/auth/refresh').send({ refreshToken: bodyRefresh }).expect(401);

    // The email and the username are free again.
    const again = await http()
      .post('/auth/sign-up')
      .send({ email: user.email, username: user.username, name: 'Someone else', password: PASSWORD })
      .expect(201);
    expect(again.body).toMatchObject({ email: user.email, username: user.username });
    expect(again.body.id).not.toBe(user.id);
    expect((await userRow(user.id)).name).toBe('gone_user');
  });

  it('refuses a wrong password with 401 invalid_password, changing nothing', async () => {
    const user = await signUp();
    const before = await rows();
    const row = await userRow(user.id);
    const mine = await membershipsOf(user.id);

    for (const password of ['wrong-password', ' ']) {
      const res = await deleteAccount(user, { password }).expect(401);
      expect(res.body).toEqual(INVALID_PASSWORD);
      expect(refreshCookieOf(res)).toBeUndefined();
    }

    expect(await rows()).toEqual(before);
    expect(await userRow(user.id)).toEqual(row);
    expect(await membershipsOf(user.id)).toEqual(mine);
    await as(http().get('/auth/me'), user).expect(200);
  });

  it('validates the body: password required, no other field', async () => {
    const user = await signUp();
    const before = await rows();

    await deleteAccount(user, {}).expect(400);
    await deleteAccount(user, { password: '' }).expect(400);
    await deleteAccount(user, { password: PASSWORD, email: user.email }).expect(400);
    await http().delete('/auth/me').send({ password: PASSWORD }).expect(401);

    expect(await rows()).toEqual(before);
    expect((await userRow(user.id)).deletedAt).toBeNull();
  });

  it('refuses an account created by a company invitation with 403 account_bound, even when it is in other companies', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const email = 'bound_user@example.com';
    await as(http().post('/users'), owner, companyId).send({ email, roleIds: [] }).expect(201);
    const { body } = await http()
      .post('/invitations/accept')
      .send({ token: invitationToken(email), password: PASSWORD })
      .expect(200);
    const id = (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0].id;
    const bound = { id, email, username: '', token: body.accessToken as string };
    const other = await signUp();
    const otherCompany = await personalCompany(other);
    await join(other, otherCompany, bound);
    const before = await rows();
    const row = await userRow(id);
    const mine = await membershipsOf(id);

    const res = await deleteAccount(bound).expect(403);

    expect(res.body).toEqual(ACCOUNT_BOUND);
    expect(refreshCookieOf(res)).toBeUndefined();
    expect(await rows()).toEqual(before);
    expect(await userRow(id)).toEqual(row);
    expect(await membershipsOf(id)).toEqual(mine);
    expect(mine).toHaveLength(2);
  });

  it('refuses the last active Admin of a company with other active members with 409 last_admin, changing nothing', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const member = await signUp();
    await join(owner, companyId, member);
    const before = await rows();
    const row = await userRow(owner.id);
    const company = await companyRow(companyId);

    const res = await deleteAccount(owner).expect(409);

    expect(res.body).toEqual(LAST_ADMIN);
    expect(await rows()).toEqual(before);
    expect(await userRow(owner.id)).toEqual(row);
    expect(await companyRow(companyId)).toEqual(company);

    // With another Admin it goes through, and the company stays active.
    await as(http().put(`/users/${member.id}/roles`), owner, companyId)
      .send({ roleIds: [await adminRoleOf(owner, companyId)] })
      .expect(200);
    await deleteAccount(owner).expect(204);
    expect(await companyRow(companyId)).toEqual(company);
    expect((await membershipsIn(companyId)).map((m) => m.userId)).toEqual([member.id]);
  });

  it('deactivates only the companies where the account is the only active member', async () => {
    const user = await signUp();
    const personal = await personalCompany(user);
    const shared = await as(http().post('/companies'), user).send({ name: 'Shared Co' }).expect(201);
    const sharedId = shared.body.id as string;
    const member = await signUp();
    await join(user, sharedId, member);
    // A deactivated member does not count as active: the company goes too.
    const solo = await as(http().post('/companies'), user).send({ name: 'Solo Co' }).expect(201);
    const soloId = solo.body.id as string;
    const disabled = await signUp();
    await join(user, soloId, disabled);
    await as(http().post(`/users/${disabled.id}/deactivate`), user, soloId).expect(200);
    await as(http().put(`/users/${member.id}/roles`), user, sharedId)
      .send({ roleIds: [await adminRoleOf(user, sharedId)] })
      .expect(200);
    const memberRow = await userRow(member.id);

    await deleteAccount(user).expect(204);

    expect((await companyRow(personal)).active).toBe(false);
    expect((await companyRow(soloId)).active).toBe(false);
    expect((await companyRow(sharedId)).active).toBe(true);
    expect((await membershipsIn(soloId)).map((m) => [m.userId, m.status])).toEqual([
      [disabled.id, 'disabled'],
    ]);
    expect(await userRow(member.id)).toEqual(memberRow);
    await as(http().get('/auth/me'), member, sharedId).expect(200);
  });

  it('refuses the platform admin with 403 platform_admin, changing nothing', async () => {
    const root = await platformAdmin();
    const before = await rows();
    const row = await userRow(root.id);

    const res = await deleteAccount(root).expect(403);

    expect(res.body).toEqual(PLATFORM_ADMIN);
    expect(await rows()).toEqual(before);
    expect(await userRow(root.id)).toEqual(row);
  });

  it('deletes the pending invitations addressed to the account and keeps the ones it sent, with its name', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const inviter = await signUp('inviter_name');
    await join(owner, companyId, inviter, [await adminRoleOf(owner, companyId)]);
    await as(http().post('/users'), inviter, companyId)
      .send({ email: 'someone@example.com', roleIds: [] })
      .expect(201);
    const elsewhere = await signUp();
    const elsewhereCompany = await personalCompany(elsewhere);
    await as(http().post('/users'), elsewhere, elsewhereCompany)
      .send({ email: inviter.email, roleIds: [] })
      .expect(201);
    expect(await membershipsOf(inviter.id)).toHaveLength(3);

    await deleteAccount(inviter).expect(204);

    // The pending one from elsewhere goes; the one it accepted stays as history.
    expect(
      (await db.select().from(invitations).where(eq(invitations.email, inviter.email))).map(
        (invitation) => [invitation.companyId, invitation.acceptedAt === null],
      ),
    ).toEqual([[companyId, false]]);
    const { body } = await as(http().get('/users/invitations'), owner, companyId).expect(200);
    expect(body.items).toEqual([
      expect.objectContaining({
        email: 'someone@example.com',
        invitedBy: { id: inviter.id, name: 'inviter_name' },
      }),
    ]);
    expect(await membershipsOf(inviter.id)).toEqual([]);
    expect(
      await db
        .select()
        .from(memberships)
        .where(and(eq(memberships.companyId, elsewhereCompany), eq(memberships.userId, elsewhere.id))),
    ).toHaveLength(1);
  });

  // Verifier probe P1: a refused deletion changes no row of any table, keeps
  // the token version, sets no cookie, and the session keeps refreshing.
  describe('a refused deletion changes nothing', () => {
    const expectRefused = async (
      user: { id: string; email: string; token: string },
      body: object,
      status: number,
      expected: object,
    ) => {
      const cookie = await signInWithCookie(user.email);
      const before = await snapshot();
      const version = (await userRow(user.id)).tokenVersion;

      const res = await deleteAccount(user, body).expect(status);

      expect(res.body).toEqual(expected);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await snapshot()).toEqual(before);
      expect((await userRow(user.id)).tokenVersion).toBe(version);
      await http().post('/auth/refresh').set('Cookie', `refresh_token=${cookie}`).expect(200);
      await as(http().get('/auth/me'), user).expect(200);
    };

    it('wrong password', async () => {
      const user = await signUp();
      await expectRefused(user, { password: 'wrong-password' }, 401, INVALID_PASSWORD);
    });

    it('platform_admin', async () => {
      const root = await platformAdmin();
      await expectRefused(root, { password: PASSWORD }, 403, PLATFORM_ADMIN);
    });

    it('account_bound, also with the bound membership deactivated', async () => {
      const owner = await signUp();
      const companyId = await personalCompany(owner);
      const email = 'bound_disabled@example.com';
      await as(http().post('/users'), owner, companyId).send({ email, roleIds: [] }).expect(201);
      const { body } = await http()
        .post('/invitations/accept')
        .send({ token: invitationToken(email), password: PASSWORD })
        .expect(200);
      const id = (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0].id;
      const bound = { id, email, token: body.accessToken as string };
      await expectRefused(bound, { password: PASSWORD }, 403, ACCOUNT_BOUND);

      await as(http().post(`/users/${id}/deactivate`), owner, companyId).expect(200);

      expect((await membershipsOf(id))[0]).toMatchObject({ status: 'disabled', bound: true });
      await expectRefused(bound, { password: PASSWORD }, 403, ACCOUNT_BOUND);
    });

    it('last_admin', async () => {
      const owner = await signUp();
      const companyId = await personalCompany(owner);
      await join(owner, companyId, await signUp());
      await expectRefused(owner, { password: PASSWORD }, 409, LAST_ADMIN);
    });
  });

  // Verifier probe P2: nothing issued before the deletion works afterwards,
  // the placeholders cannot be registered, and the account is gone from the
  // companies it was in.
  it('leaves no way back in and no trace in the member lists', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const user = await signUp('probe_gone');
    await join(owner, companyId, user);
    const verifyToken = mailbox
      .filter({ to: user.email })
      .find((mail) => mail.link('/verify-email'))!
      .link('/verify-email')
      .searchParams.get('token')!;
    const sent = mailbox.filter({ to: user.email }).length;
    await http().post('/auth/forgot-password').send({ email: user.email }).expect(202);
    await vi.waitFor(() => expect(mailbox.filter({ to: user.email }).length).toBe(sent + 1));
    const resetToken = mailbox
      .filter({ to: user.email })
      .at(-1)!
      .link('/reset-password')
      .searchParams.get('token')!;

    await deleteAccount(user).expect(204);

    await http().post('/auth/verify-email').send({ token: verifyToken }).expect(400);
    await http().post('/auth/reset-password').send({ token: resetToken, password: 'brand-new-123' }).expect(400);
    expect((await userRow(user.id)).password).toBe('');

    const placeholders = { email: `deleted+${user.id}@invalid`, username: `deleted-${user.id}` };
    await http()
      .post('/auth/sign-up')
      .send({ email: placeholders.email, username: 'fresh_name', name: 'x', password: PASSWORD })
      .expect(400);
    await http()
      .post('/auth/sign-up')
      .send({ email: 'fresh@example.com', username: placeholders.username, name: 'x', password: PASSWORD })
      .expect(400);
    await as(http().post('/users'), owner, companyId)
      .send({ email: placeholders.email, roleIds: [] })
      .expect(400);

    await as(http().get('/auth/me'), user).expect(401);
    await as(http().patch('/auth/me'), user).send({ name: 'back' }).expect(401);
    await deleteAccount(user).expect(401);
    await as(http().get('/companies/mine'), user).expect(401);
    await as(http().post('/auth/sign-out-all'), user).expect(401);
    await as(http().get('/users'), user, companyId).expect(401);

    const listed = (await as(http().get('/users'), owner, companyId).expect(200)).body.items as {
      userId: string;
    }[];
    expect(listed.map((member) => member.userId)).not.toContain(user.id);
    expect(
      (await as(http().get('/users?q=probe_gone'), owner, companyId).expect(200)).body.items,
    ).toEqual([]);
    await as(http().get(`/users/${user.id}`), owner, companyId).expect(404);

    // The same email and username, a new account: not a member of anything.
    const again = await signUp('probe_gone');
    expect(again.email).toBe(user.email);
    expect((await as(http().get('/auth/me'), again, companyId).expect(403)).body.code).toBe('not_a_member');
  });

  // Verifier probe P3: like sign-out-all, the route reads no cookie and sets
  // none, so an Origin outside CORS_ORIGINS does not stop it clearing it.
  it('clears the cookie whatever the Origin, like sign-out-all', async () => {
    for (const route of ['sign-out-all', 'delete'] as const) {
      const user = await signUp();
      const cookie = await signInWithCookie(user.email);
      const req =
        route === 'delete'
          ? as(http().delete('/auth/me'), user).send({ password: PASSWORD })
          : as(http().post('/auth/sign-out-all'), user);

      const res = await req.set('Origin', OTHER_ORIGIN).set('Cookie', `refresh_token=${cookie}`).expect(204);

      expect(refreshCookieOf(res)).toEqual(CLEARED_COOKIE);
      await http().post('/auth/refresh').set('Cookie', `refresh_token=${cookie}`).expect(401);
    }
  });

  // Verifier probe P4: a deactivated Admin is not an active one, so it is
  // never the last active Admin and its company stays as it was.
  it('lets a deactivated Admin go, leaving the company as it was', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const adminRole = await adminRoleOf(owner, companyId);
    const disabledAdmin = await signUp();
    await join(owner, companyId, disabledAdmin, [adminRole]);
    await join(owner, companyId, await signUp());
    await as(http().post(`/users/${disabledAdmin.id}/deactivate`), owner, companyId).expect(200);
    const company = await companyRow(companyId);
    const others = (await membershipsIn(companyId)).filter((m) => m.userId !== disabledAdmin.id);

    await deleteAccount(disabledAdmin).expect(204);

    expect(await companyRow(companyId)).toEqual(company);
    expect(await membershipsIn(companyId)).toEqual(others);
  });

  // Verifier probe P5: the only active member goes, Admin or not.
  it('deactivates a company where it is the only active member without being its Admin', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const user = await signUp();
    await join(owner, companyId, user);
    await db
      .update(memberships)
      .set({ status: 'disabled' })
      .where(and(eq(memberships.companyId, companyId), eq(memberships.userId, owner.id)));

    await deleteAccount(user).expect(204);

    expect((await companyRow(companyId)).active).toBe(false);
  });

  it('keeps the name of the creator on the companies it created', async () => {
    const creator = await signUp('creator_name');
    const created = await as(http().post('/companies'), creator).send({ name: 'Kept Co' }).expect(201);

    await deleteAccount(creator).expect(204);

    const company = await companyRow(created.body.id as string);
    expect(company.createdBy).toBe(creator.id);
    expect((await userRow(creator.id)).name).toBe('creator_name');
  });
});
