import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { and, eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { membershipRoles, memberships, users } from '#/schema';
import {
  e2eHelpers,
  PASSWORD,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

// frontend-readiness S5 (T6, plan L27): POST /companies/:id/leave.
describe('Leaving a company (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  const NOT_A_MEMBER = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You are not a member of this company',
    code: 'not_a_member',
  };
  const COMPANY_BOUND = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You cannot leave the company your account belongs to',
    code: 'company_bound',
  };
  const LAST_ADMIN = {
    statusCode: 409,
    error: 'Conflict',
    message: 'The company must keep at least one active Admin',
    code: 'last_admin',
  };
  const MISMATCH = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'X-Company-Id must be the company in the path',
    code: 'company_mismatch',
  };

  beforeAll(async () => {
    ({ app, db, mailbox, close } = await createTestApp());
  });

  afterAll(() => close());

  const as = (req: request.Test, user: { token: string }, companyId?: string) => {
    req.set('Authorization', `Bearer ${user.token}`);
    return companyId ? req.set('X-Company-Id', companyId) : req;
  };

  const leave = (user: { token: string }, companyId: string, header: string | null = companyId) =>
    as(http().post(`/companies/${companyId}/leave`), user, header ?? undefined);

  const invitationToken = (to: string) => {
    const mail = mailbox.filter({ to }).at(-1);
    if (!mail) throw new Error(`No email to ${to}`);
    return mail.link('/accept-invitation').searchParams.get('token')!;
  };

  const personalCompany = async (user: SignedUpUser) =>
    (await as(http().get('/companies/mine'), user).expect(200)).body[0].id as string;

  const createRole = async (admin: SignedUpUser, companyId: string, permissions: string[]) =>
    (
      await as(http().post('/roles'), admin, companyId)
        .send({ name: `role_${Math.random().toString(36).slice(2, 8)}`, permissions })
        .expect(201)
    ).body.id as string;

  const adminRoleOf = async (admin: SignedUpUser, companyId: string) =>
    (await as(http().get('/roles'), admin, companyId).expect(200)).body[0].id as string;

  // An existing account joins through POST /users and the link.
  const join = async (admin: SignedUpUser, companyId: string, user: SignedUpUser, roleIds: string[]) => {
    await as(http().post('/users'), admin, companyId)
      .send({ email: user.email, roleIds })
      .expect(201);
    await as(http().post('/invitations/accept'), user)
      .send({ token: invitationToken(user.email) })
      .expect(200);
  };

  // A new email accepts with a password: the account is created by the
  // invitation, so it belongs to that company.
  const joinAsNewAccount = async (admin: SignedUpUser, companyId: string, email: string, roleIds: string[]) => {
    await as(http().post('/users'), admin, companyId).send({ email, roleIds }).expect(201);
    const { body } = await http()
      .post('/invitations/accept')
      .send({ token: invitationToken(email), password: PASSWORD })
      .expect(200);
    const id = (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0].id;
    return { id, email, token: body.accessToken as string };
  };

  const membership = async (companyId: string, userId: string) =>
    (
      await db
        .select()
        .from(memberships)
        .where(and(eq(memberships.companyId, companyId), eq(memberships.userId, userId)))
    )[0] ?? null;

  const heldRoles = async (companyId: string, userId: string) =>
    (
      await db
        .select({ roleId: membershipRoles.roleId })
        .from(membershipRoles)
        .where(and(eq(membershipRoles.companyId, companyId), eq(membershipRoles.userId, userId)))
    ).map((row) => row.roleId);

  const tokenVersion = async (userId: string) =>
    (await db.select({ v: users.tokenVersion }).from(users).where(eq(users.id, userId)))[0].v;

  const allMemberships = async (userId: string) =>
    db.select().from(memberships).where(eq(memberships.userId, userId));

  it('leaves: 204 without body, the membership and its roles deleted, nothing else touched', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const roleId = await createRole(owner, companyId, ['users.view']);
    const user = await signUp();
    const personal = await personalCompany(user);
    await join(owner, companyId, user, [roleId]);
    expect(await membership(companyId, user.id)).toMatchObject({ status: 'active', bound: false });
    expect(await heldRoles(companyId, user.id)).toEqual([roleId]);
    const others = (await allMemberships(user.id)).filter((m) => m.companyId !== companyId);
    const ownerMembership = await membership(companyId, owner.id);
    const version = await tokenVersion(user.id);
    const before = await rows();

    const res = await leave(user, companyId).expect(204);

    expect(res.text).toBe('');
    expect(await membership(companyId, user.id)).toBeNull();
    expect(await heldRoles(companyId, user.id)).toEqual([]);
    expect(await rows()).toEqual({
      ...before,
      memberships: before.memberships - 1,
      membershipRoles: before.membershipRoles - 1,
    });
    expect((await allMemberships(user.id)).filter((m) => m.companyId !== companyId)).toEqual(others);
    expect(await membership(companyId, owner.id)).toEqual(ownerMembership);
    expect(await tokenVersion(user.id)).toBe(version);

    // The same token keeps working elsewhere, but not in the company it left.
    expect((await as(http().get('/auth/me'), user, companyId).expect(403)).body).toEqual(NOT_A_MEMBER);
    await as(http().get('/auth/me'), user, personal).expect(200);
    const mine = (await as(http().get('/companies/mine'), user).expect(200)).body as { id: string }[];
    expect(mine.map((c) => c.id)).toEqual([personal]);
    expect((await leave(user, companyId).expect(403)).body).toEqual(NOT_A_MEMBER);
    await as(http().get(`/users/${user.id}`), owner, companyId).expect(404);
  });

  it('refuses the company that created the account (403 company_bound), changing nothing', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const roleId = await createRole(owner, companyId, ['users.view']);
    const bound = await joinAsNewAccount(owner, companyId, `bound_${Date.now()}@example.com`, [roleId]);
    const before = await rows();
    const row = await membership(companyId, bound.id);
    expect(row).toMatchObject({ status: 'active', bound: true });
    const version = await tokenVersion(bound.id);

    expect((await leave(bound, companyId).expect(403)).body).toEqual(COMPANY_BOUND);

    expect(await rows()).toEqual(before);
    expect(await membership(companyId, bound.id)).toEqual(row);
    expect(await heldRoles(companyId, bound.id)).toEqual([roleId]);
    expect(await tokenVersion(bound.id)).toBe(version);
  });

  it('refuses the last active Admin (409 last_admin), changing nothing; another active Admin lets them leave', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const adminRoleId = await adminRoleOf(owner, companyId);
    const second = await signUp();
    await join(owner, companyId, second, [adminRoleId]);
    await as(http().post(`/users/${second.id}/deactivate`), owner, companyId).expect(200);
    const before = await rows();
    const row = await membership(companyId, owner.id);

    // A disabled Admin does not count.
    expect((await leave(owner, companyId).expect(409)).body).toEqual(LAST_ADMIN);

    expect(await rows()).toEqual(before);
    expect(await membership(companyId, owner.id)).toEqual(row);
    expect(await heldRoles(companyId, owner.id)).toEqual([adminRoleId]);

    await as(http().post(`/users/${second.id}/reactivate`), owner, companyId).expect(200);
    await leave(owner, companyId).expect(204);
    expect(await membership(companyId, owner.id)).toBeNull();
    expect(await heldRoles(companyId, second.id)).toEqual([adminRoleId]);
    // The last Admin now is the one left.
    expect((await leave(second, companyId).expect(409)).body).toEqual(LAST_ADMIN);
  });

  it('may leave the last company: the account stays, with no companies', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const helper = await signUp();
    await join(owner, companyId, helper, [await adminRoleOf(owner, companyId)]);

    await leave(owner, companyId).expect(204);

    expect((await as(http().get('/companies/mine'), owner).expect(200)).body).toEqual([]);
    expect(await allMemberships(owner.id)).toEqual([]);
    await as(http().get('/auth/me'), owner).expect(200);
  });

  it('comes back only with a new invitation, which is not bound', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const roleId = await createRole(owner, companyId, ['users.view']);
    const user = await signUp();
    await join(owner, companyId, user, [roleId]);
    const spent = invitationToken(user.email);

    await leave(user, companyId).expect(204);

    expect(
      (await as(http().post('/invitations/accept'), user).send({ token: spent }).expect(400)).body
        .code,
    ).toBe('invalid_invitation');
    expect(await membership(companyId, user.id)).toBeNull();

    await join(owner, companyId, user, [roleId]);
    expect(await membership(companyId, user.id)).toMatchObject({ status: 'active', bound: false });
    expect(await heldRoles(companyId, user.id)).toEqual([roleId]);
    await as(http().get('/auth/me'), user, companyId).expect(200);
  });

  it('needs X-Company-Id (400 company_required) equal to :id (403 company_mismatch) and a valid id, changing nothing', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const helper = await signUp();
    const other = await personalCompany(helper);
    await join(owner, companyId, helper, [await adminRoleOf(owner, companyId)]);
    const before = await rows();

    expect((await leave(owner, companyId, null).expect(400)).body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'This route needs the X-Company-Id header',
      code: 'company_required',
    });
    expect(
      (await as(http().post(`/companies/${companyId}/leave`), owner, other).expect(403)).body,
    ).toEqual(NOT_A_MEMBER);
    expect(
      (await as(http().post(`/companies/${other}/leave`), owner, companyId).expect(403)).body,
    ).toEqual(MISMATCH);
    expect(
      (await as(http().post('/companies/not-a-uuid/leave'), owner, companyId).expect(400)).body,
    ).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Validation failed (uuid is expected)',
    });
    await http().post(`/companies/${companyId}/leave`).expect(401);

    expect(await rows()).toEqual(before);
  });

  it('answers 403 not_a_member to a disabled member and to the platform admin who is not a member, changing nothing', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const user = await signUp();
    await join(owner, companyId, user, []);
    await as(http().post(`/users/${user.id}/deactivate`), owner, companyId).expect(200);
    const root = await platformAdmin();
    const before = await rows();

    expect((await leave(user, companyId).expect(403)).body).toEqual(NOT_A_MEMBER);
    expect((await leave(root, companyId).expect(403)).body).toEqual(NOT_A_MEMBER);

    expect(await rows()).toEqual(before);
    expect(await membership(companyId, user.id)).toMatchObject({ status: 'disabled' });
  });

  // A company the platform admin creates for `adminEmail`, who is invited as
  // its Admin.
  const createFor = async (adminEmail: string) => {
    const root = await platformAdmin();
    const { body } = await as(http().post('/companies'), root)
      .send({ name: `Client ${Math.random().toString(36).slice(2, 8)}`, adminEmail })
      .expect(201);
    return body.id as string;
  };

  const memberBound = async (admin: { token: string }, companyId: string, userId: string) =>
    (await as(http().get(`/users/${userId}`), admin, companyId).expect(200)).body.bound as boolean;

  it('binds the new account of an adminEmail invitation: leaving answers 403 company_bound, changing nothing', async () => {
    const email = `client_admin_${Date.now()}@example.com`;
    const companyId = await createFor(email);
    const { body } = await http()
      .post('/invitations/accept')
      .send({ token: invitationToken(email), password: PASSWORD })
      .expect(200);
    const admin = { token: body.accessToken as string };
    const id = (await db.select({ id: users.id }).from(users).where(eq(users.email, email)))[0].id;
    const row = await membership(companyId, id);
    expect(row).toMatchObject({ status: 'active', bound: true });
    const before = await rows();

    expect((await leave(admin, companyId).expect(403)).body).toEqual(COMPANY_BOUND);

    expect(await rows()).toEqual(before);
    expect(await membership(companyId, id)).toEqual(row);
  });

  it('does not bind an existing account invited by adminEmail: as the only Admin, leaving answers 409 last_admin', async () => {
    const user = await signUp();
    const companyId = await createFor(user.email);
    await as(http().post('/invitations/accept'), user)
      .send({ token: invitationToken(user.email) })
      .expect(200);
    const row = await membership(companyId, user.id);
    expect(row).toMatchObject({ status: 'active', bound: false });
    const before = await rows();

    expect((await leave(user, companyId).expect(409)).body).toEqual(LAST_ADMIN);

    expect(await rows()).toEqual(before);
    expect(await membership(companyId, user.id)).toEqual(row);
    expect(await heldRoles(companyId, user.id)).toEqual([await adminRoleOf(user, companyId)]);
  });

  it('binds per company: bound in A and not in B, the account leaves B and is still refused in A', async () => {
    const ownerA = await signUp();
    const companyA = await personalCompany(ownerA);
    const ownerB = await signUp();
    const companyB = await personalCompany(ownerB);
    const created = await joinAsNewAccount(ownerA, companyA, `per_company_${Date.now()}@example.com`, []);
    const user = { ...created, username: '' } as SignedUpUser;
    await join(ownerB, companyB, user, []);

    expect(await memberBound(ownerA, companyA, user.id)).toBe(true);
    expect(await memberBound(ownerB, companyB, user.id)).toBe(false);

    await leave(user, companyB).expect(204);

    expect(await membership(companyB, user.id)).toBeNull();
    await as(http().get(`/users/${user.id}`), ownerB, companyB).expect(404);
    const inA = await membership(companyA, user.id);
    const before = await rows();
    expect((await leave(user, companyA).expect(403)).body).toEqual(COMPANY_BOUND);
    expect(await rows()).toEqual(before);
    expect(await membership(companyA, user.id)).toEqual(inA);
    expect(await memberBound(ownerA, companyA, user.id)).toBe(true);
  });

  it('does not count an invited Admin as another Admin (409 last_admin), changing nothing', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const adminRoleId = await adminRoleOf(owner, companyId);
    const pending = await signUp();
    await as(http().post('/users'), owner, companyId)
      .send({ email: pending.email, roleIds: [adminRoleId] })
      .expect(201);
    expect(await membership(companyId, pending.id)).toMatchObject({ status: 'invited' });
    const before = await rows();
    const row = await membership(companyId, owner.id);

    expect((await leave(owner, companyId).expect(409)).body).toEqual(LAST_ADMIN);

    expect(await rows()).toEqual(before);
    expect(await membership(companyId, owner.id)).toEqual(row);
  });

  it('answers 403 company_inactive in a deactivated company, changing nothing', async () => {
    const owner = await signUp();
    const companyId = await personalCompany(owner);
    const user = await signUp();
    await join(owner, companyId, user, []);
    const root = await platformAdmin();
    await as(http().post(`/companies/${companyId}/deactivate`), root).expect(200);
    const before = await rows();
    const row = await membership(companyId, user.id);

    expect((await leave(user, companyId).expect(403)).body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'This company is deactivated',
      code: 'company_inactive',
    });

    expect(await rows()).toEqual(before);
    expect(await membership(companyId, user.id)).toEqual(row);
  });

  it('a company created with POST /companies is not bound for its creator', async () => {
    const user = await signUp();
    const { body } = await as(http().post('/companies'), user).send({ name: 'Leavable' }).expect(201);

    expect(await membership(body.id, user.id)).toMatchObject({ status: 'active', bound: false });
    expect((await allMemberships(user.id)).map((m) => m.bound)).toEqual([false, false]);
  });
});
