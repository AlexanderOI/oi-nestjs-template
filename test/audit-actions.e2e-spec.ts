import { and, eq } from 'drizzle-orm';
import type request from 'supertest';
import { AUDIT_DESCRIPTIONS, AuditAction } from '#/modules/audit/audit-actions';
import { AuditRepository } from '#/modules/audit/audit.repository';
import { ALL_COMPANY_PERMISSIONS } from '#/modules/authorization/permissions';
import {
  auditLogs,
  companies,
  invitations,
  memberships,
  roles,
  users,
} from '#/schema';
import { auditSettled } from './support/audit.js';
import {
  e2eHelpers,
  PASSWORD,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

// Every action of the catalog, made through its HTTP route, and the single
// audit row it leaves. The log is emptied before each request, so "one row"
// means one row for that request.
describe('Audit records of each action (e2e)', () => {
  let t: TestApp;
  const { http, signUp, platformAdmin } = e2eHelpers(() => t);

  const PNG = Buffer.from(
    '89504e470d0a1a0a0000000d494844520000000100000001',
    'hex',
  );
  const NEW_PASSWORD = 'brand-new-secret-456';

  // Every row read during the run, and every secret used in it.
  const seen: (typeof auditLogs.$inferSelect)[] = [];
  const secrets = new Set<string>([PASSWORD, NEW_PASSWORD]);

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(() => t.close());

  afterEach(() => vi.restoreAllMocks());

  const as = (
    req: request.Test,
    user: { token: string },
    companyId?: string,
  ) => {
    req.set('Authorization', `Bearer ${user.token}`);
    return companyId ? req.set('X-Company-Id', companyId) : req;
  };

  const logged = async () => {
    await auditSettled(t.app);
    const rows = await t.db.select().from(auditLogs);
    seen.push(...rows);
    return rows;
  };

  const clear = async () => {
    await logged();
    await t.db.delete(auditLogs);
  };

  const run = async (req: () => request.Test, status: number) => {
    await clear();
    return req().expect(status);
  };

  const expectRow = async (
    action: AuditAction,
    expected: {
      userId: string;
      companyId: string | null;
      entityId: string;
      before: unknown;
      after: unknown;
    },
  ) => {
    const rows = await logged();
    expect(rows).toEqual([
      {
        id: expect.any(String),
        createdAt: expect.any(Date),
        action,
        description: AUDIT_DESCRIPTIONS[action],
        ...expected,
      },
    ]);
  };

  const expectNothing = async () => expect(await logged()).toEqual([]);

  const newCompany = async (owner: SignedUpUser) =>
    (
      await as(http().post('/companies'), owner)
        .send({ name: `Audit ${owner.username}` })
        .expect(201)
    ).body as { id: string; name: string; slug: string };

  const adminRoleOf = async (companyId: string) => {
    const [role] = await t.db
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(and(eq(roles.companyId, companyId), eq(roles.isSystem, true)));
    return role;
  };

  const newRole = async (
    admin: SignedUpUser,
    companyId: string,
    name: string,
    permissions: string[] = ['users.view'],
  ) => {
    const { body } = await as(http().post('/roles'), admin, companyId)
      .send({ name, permissions })
      .expect(201);
    return { id: body.id as string, name };
  };

  const linkToken = (to: string, path: string) => {
    const token = t.mailbox
      .filter({ to })
      .at(-1)!
      .link(path)
      .searchParams.get('token')!;
    secrets.add(token);
    return token;
  };

  const invitationOf = async (companyId: string, email: string) => {
    const [row] = await t.db
      .select({ id: invitations.id, tokenHash: invitations.tokenHash })
      .from(invitations)
      .where(
        and(eq(invitations.companyId, companyId), eq(invitations.email, email)),
      );
    secrets.add(row.tokenHash);
    return row.id;
  };

  // Invites an existing account and accepts, so it is an active member.
  const join = async (
    admin: SignedUpUser,
    companyId: string,
    user: SignedUpUser,
    roleIds: string[],
  ) => {
    await as(http().post('/users'), admin, companyId)
      .send({ email: user.email, roleIds })
      .expect(201);
    await as(http().post('/invitations/accept'), user)
      .set('X-Auth-Transport', 'body')
      .send({ token: linkToken(user.email, '/accept-invitation') })
      .expect(200);
  };

  const side = async () => {
    const admin = await signUp();
    const company = await newCompany(admin);
    return { admin, company, adminRole: await adminRoleOf(company.id) };
  };

  it('records nothing for a public sign-up', async () => {
    await clear();

    await signUp();

    await expectNothing();
  });

  describe('roles', () => {
    it('records creating, updating and deleting a role with its full content', async () => {
      const { admin, company } = await side();

      const created = await run(
        () =>
          as(http().post('/roles'), admin, company.id).send({
            name: 'Sales',
            description: 'Sells',
            permissions: ['users.view', 'roles.view'],
          }),
        201,
      );
      const id = created.body.id as string;
      const row = { userId: admin.id, companyId: company.id, entityId: id };
      const first = {
        name: 'Sales',
        description: 'Sells',
        permissions: ['roles.view', 'users.view'],
      };
      await expectRow(AuditAction.CREATE_ROLE, {
        ...row,
        before: null,
        after: first,
      });

      await run(
        () =>
          as(
            http().patch(`/roles/${id.toUpperCase()}`),
            admin,
            company.id,
          ).send({
            name: 'Support',
            permissions: ['users.view'],
          }),
        200,
      );
      const second = { ...first, name: 'Support', permissions: ['users.view'] };
      await expectRow(AuditAction.UPDATE_ROLE, {
        ...row,
        before: first,
        after: second,
      });

      await run(
        () =>
          as(http().patch(`/roles/${id}`), admin, company.id).send({
            name: 'Support',
            permissions: ['users.view'],
          }),
        200,
      );
      await expectNothing();

      await run(
        () => as(http().delete(`/roles/${id}`), admin, company.id),
        204,
      );
      await expectRow(AuditAction.DELETE_ROLE, {
        ...row,
        before: second,
        after: null,
      });
    });

    it('records nothing for a refused request', async () => {
      const { admin, company, adminRole } = await side();
      const member = await signUp();
      const viewer = await newRole(admin, company.id, 'Viewer', ['roles.view']);
      await join(admin, company.id, member, [viewer.id]);

      await run(
        () =>
          as(http().post('/roles'), member, company.id).send({
            name: 'X',
            permissions: [],
          }),
        403,
      );
      await expectNothing();

      await run(
        () =>
          as(
            http().delete('/roles/00000000-0000-4000-8000-000000000000'),
            admin,
            company.id,
          ),
        404,
      );
      await expectNothing();

      await run(
        () =>
          as(http().post('/roles'), admin, company.id).send({
            name: adminRole.name,
            permissions: [],
          }),
        409,
      );
      await expectNothing();
    });
  });

  describe('members', () => {
    it('records role changes, deactivation, reactivation and a password reset', async () => {
      const { admin, company } = await side();
      const zeta = await newRole(admin, company.id, 'zeta');
      const alpha = await newRole(admin, company.id, 'Alpha');
      const member = await signUp();
      await join(admin, company.id, member, [zeta.id]);
      const url = `/users/${member.id}`;
      const row = {
        userId: admin.id,
        companyId: company.id,
        entityId: member.id,
      };

      await run(
        () =>
          as(http().put(`${url}/roles`), admin, company.id).send({
            roleIds: [zeta.id, alpha.id],
          }),
        200,
      );
      await expectRow(AuditAction.UPDATE_USER_ROLES, {
        ...row,
        before: { roles: [zeta] },
        after: { roles: [alpha, zeta] },
      });

      await run(
        () =>
          as(http().put(`${url}/roles`), admin, company.id).send({
            roleIds: [alpha.id, zeta.id],
          }),
        200,
      );
      await expectNothing();

      await run(
        () => as(http().post(`${url}/deactivate`), admin, company.id),
        200,
      );
      await expectRow(AuditAction.DEACTIVATE_USER, {
        ...row,
        before: { status: 'active' },
        after: { status: 'disabled' },
      });

      await run(
        () => as(http().post(`${url}/deactivate`), admin, company.id),
        200,
      );
      await expectNothing();

      await run(
        () => as(http().post(`${url}/reactivate`), admin, company.id),
        200,
      );
      await expectRow(AuditAction.REACTIVATE_USER, {
        ...row,
        before: { status: 'disabled' },
        after: { status: 'active' },
      });

      await run(
        () => as(http().post(`${url}/reactivate`), admin, company.id),
        200,
      );
      await expectNothing();

      await run(
        () => as(http().post(`${url}/password-reset`), admin, company.id),
        202,
      );
      await expectRow(AuditAction.RESET_USER_PASSWORD, {
        ...row,
        before: null,
        after: null,
      });
    });
  });

  describe('invitations', () => {
    it('records inviting, resending and cancelling under the invitation id', async () => {
      const { admin, company } = await side();
      const role = await newRole(admin, company.id, 'Guest');
      const email = 'nobody-yet@example.com';
      const data = { email, roles: [role] };

      await run(
        () =>
          as(http().post('/users'), admin, company.id).send({
            email: 'Nobody-Yet@example.com',
            roleIds: [role.id],
          }),
        201,
      );
      const id = await invitationOf(company.id, email);
      const row = { userId: admin.id, companyId: company.id, entityId: id };
      await expectRow(AuditAction.INVITE_USER, {
        ...row,
        before: null,
        after: data,
      });

      await run(
        () =>
          as(http().post(`/users/invitations/${id}/resend`), admin, company.id),
        200,
      );
      await expectRow(AuditAction.RESEND_INVITATION, {
        ...row,
        before: null,
        after: data,
      });
      await invitationOf(company.id, email);

      await run(
        () => as(http().delete(`/users/invitations/${id}`), admin, company.id),
        204,
      );
      await expectRow(AuditAction.CANCEL_INVITATION, {
        ...row,
        before: data,
        after: null,
      });
    });

    // The invitation is already saved when its email is queued.
    it('records inviting and resending even when the email cannot be queued', async () => {
      const owner = await signUp('audit_inv_queue');
      const { id: companyId } = await newCompany(owner);
      const role = await newRole(owner, companyId, 'Queued');
      const email = 'audit.queue@example.com';
      const add = vi
        .spyOn(t.queues.mail, 'add')
        .mockRejectedValue(new Error('no queue'));

      await run(
        () =>
          as(http().post('/users'), owner, companyId).send({
            email,
            roleIds: [role.id],
          }),
        500,
      );
      const [saved] = await t.db
        .select({ id: invitations.id })
        .from(invitations)
        .where(eq(invitations.email, email));
      const row = {
        userId: owner.id,
        companyId,
        entityId: saved.id,
        before: null,
        after: { email, roles: [role] },
      };
      await expectRow(AuditAction.INVITE_USER, row);

      await run(
        () =>
          as(
            http().post(`/users/invitations/${saved.id}/resend`),
            owner,
            companyId,
          ),
        500,
      );
      const [resent] = await logged();
      expect(resent).toMatchObject({
        action: 'RESEND_INVITATION',
        companyId,
        after: row.after,
      });
      expect(add).toHaveBeenCalled();
    });

    it('records accepting with a new account, as that account', async () => {
      const { admin, company } = await side();
      const role = await newRole(admin, company.id, 'Guest');
      const email = 'fresh-account@example.com';
      await as(http().post('/users'), admin, company.id)
        .send({ email, roleIds: [role.id] })
        .expect(201);
      const id = await invitationOf(company.id, email);
      const token = linkToken(email, '/accept-invitation');

      await run(
        () =>
          http()
            .post('/invitations/accept')
            .set('X-Auth-Transport', 'body')
            .send({ token, password: NEW_PASSWORD }),
        200,
      );

      const [user] = await t.db
        .select()
        .from(users)
        .where(eq(users.email, email));
      await expectRow(AuditAction.ACCEPT_INVITATION, {
        userId: user.id,
        companyId: company.id,
        entityId: id,
        before: null,
        after: { email, roles: [role] },
      });
    });

    it('records accepting with an existing account', async () => {
      const { admin, company } = await side();
      const role = await newRole(admin, company.id, 'Guest');
      const user = await signUp();
      await as(http().post('/users'), admin, company.id)
        .send({ email: user.email, roleIds: [role.id] })
        .expect(201);
      const id = await invitationOf(company.id, user.email);
      const token = linkToken(user.email, '/accept-invitation');

      await run(
        () =>
          as(http().post('/invitations/accept'), user)
            .set('X-Auth-Transport', 'body')
            .send({ token }),
        200,
      );

      await expectRow(AuditAction.ACCEPT_INVITATION, {
        userId: user.id,
        companyId: company.id,
        entityId: id,
        before: null,
        after: { email: user.email, roles: [role] },
      });
    });
  });

  describe('companies', () => {
    it('records creating a company, and the invitation of its Admin', async () => {
      const owner = await signUp();

      const own = await run(
        () => as(http().post('/companies'), owner).send({ name: 'Own Co' }),
        201,
      );
      await expectRow(AuditAction.CREATE_COMPANY, {
        userId: owner.id,
        companyId: own.body.id,
        entityId: own.body.id,
        before: null,
        after: { name: 'Own Co', slug: own.body.slug, active: true },
      });

      const platform = await platformAdmin();
      const adminEmail = 'their-admin@example.com';
      const theirs = await run(
        () =>
          as(http().post('/companies'), platform).send({
            name: 'Their Co',
            adminEmail,
          }),
        201,
      );

      const companyId = theirs.body.id as string;
      const rows = await logged();
      const row = {
        id: expect.any(String),
        createdAt: expect.any(Date),
        userId: platform.id,
        companyId,
        before: null,
      };
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          {
            ...row,
            action: 'CREATE_COMPANY',
            description: AUDIT_DESCRIPTIONS.CREATE_COMPANY,
            entityId: companyId,
            after: { name: 'Their Co', slug: theirs.body.slug, active: true },
          },
          {
            ...row,
            action: 'INVITE_USER',
            description: AUDIT_DESCRIPTIONS.INVITE_USER,
            entityId: await invitationOf(companyId, adminEmail),
            after: { email: adminEmail, roles: [await adminRoleOf(companyId)] },
          },
        ]),
      );
    });

    it('records renaming it and changing its logo', async () => {
      const { admin, company } = await side();
      const url = `/companies/${company.id}`;
      const row = {
        userId: admin.id,
        companyId: company.id,
        entityId: company.id,
      };
      const first = { name: company.name, slug: company.slug, active: true };
      const second = { ...first, name: 'Renamed' };
      const storedLogo = async () => {
        const [stored] = await t.db
          .select({ logo: companies.logo })
          .from(companies)
          .where(eq(companies.id, company.id));
        return stored.logo;
      };

      await run(
        () =>
          as(http().patch(url), admin, company.id).send({ name: 'Renamed' }),
        200,
      );
      await expectRow(AuditAction.UPDATE_COMPANY, {
        ...row,
        before: first,
        after: second,
      });

      await run(
        () =>
          as(http().patch(url), admin, company.id).send({
            name: 'Renamed',
            slug: company.slug,
          }),
        200,
      );
      await expectNothing();

      await run(() => as(http().delete(`${url}/logo`), admin, company.id), 200);
      await expectNothing();

      await run(
        () =>
          as(http().put(`${url}/logo`), admin, company.id).attach(
            'logo',
            PNG,
            'a.png',
          ),
        200,
      );
      const logo = await storedLogo();
      await expectRow(AuditAction.UPDATE_COMPANY_LOGO, {
        ...row,
        before: null,
        after: { logo },
      });

      await run(
        () =>
          as(http().put(`${url}/logo`), admin, company.id).attach(
            'logo',
            PNG,
            'b.png',
          ),
        200,
      );
      const next = await storedLogo();
      await expectRow(AuditAction.UPDATE_COMPANY_LOGO, {
        ...row,
        before: { logo },
        after: { logo: next },
      });

      await run(() => as(http().delete(`${url}/logo`), admin, company.id), 200);
      await expectRow(AuditAction.DELETE_COMPANY_LOGO, {
        ...row,
        before: { logo: next },
        after: null,
      });
    });

    // Queueing the email may stall or fail; the invitation is already saved.
    it('records the invitation of its Admin before queueing the email', async () => {
      const platform = await platformAdmin();
      await clear();
      let atQueueing: string[] = [];
      vi.spyOn(t.queues.mail, 'add').mockImplementation(async () => {
        atQueueing = (await logged()).map(({ action }) => action);
        throw new Error('no queue');
      });

      await as(http().post('/companies'), platform)
        .send({ name: 'Queue Co', adminEmail: 'queue-admin@example.com' })
        .expect(201);

      expect(atQueueing.sort()).toEqual(['CREATE_COMPANY', 'INVITE_USER']);
    });

    it('records deactivating and reactivating it', async () => {
      const { company } = await side();
      const platform = await platformAdmin();
      const url = `/companies/${company.id}`;
      const row = {
        userId: platform.id,
        companyId: company.id,
        entityId: company.id,
      };

      const { body: deactivated } = await run(
        () => as(http().post(`${url}/deactivate`), platform),
        200,
      );
      await expectRow(AuditAction.DEACTIVATE_COMPANY, {
        ...row,
        before: { status: 'active' },
        after: { status: 'inactive' },
      });

      const { body: repeated } = await run(
        () => as(http().post(`${url}/deactivate`), platform),
        200,
      );
      expect(repeated).toEqual(deactivated);
      await expectNothing();

      await run(() => as(http().post(`${url}/reactivate`), platform), 200);
      await expectRow(AuditAction.REACTIVATE_COMPANY, {
        ...row,
        before: { status: 'inactive' },
        after: { status: 'active' },
      });

      await run(() => as(http().post(`${url}/reactivate`), platform), 200);
      await expectNothing();
    });

    it('records a member leaving with the roles held', async () => {
      const { admin, company } = await side();
      const zeta = await newRole(admin, company.id, 'zeta');
      const alpha = await newRole(admin, company.id, 'Alpha');
      const member = await signUp();
      await join(admin, company.id, member, [zeta.id, alpha.id]);

      await run(
        () =>
          as(http().post(`/companies/${company.id}/leave`), member, company.id),
        204,
      );

      await expectRow(AuditAction.LEAVE_COMPANY, {
        userId: member.id,
        companyId: company.id,
        entityId: company.id,
        before: { roles: ['Alpha', 'zeta'] },
        after: null,
      });
    });
  });

  describe('own account', () => {
    const own = (user: SignedUpUser) => ({
      userId: user.id,
      companyId: null,
      entityId: user.id,
    });
    const avatarOf = async (id: string) =>
      (
        await t.db
          .select({ avatar: users.avatar })
          .from(users)
          .where(eq(users.id, id))
      )[0].avatar;

    it('records profile and avatar changes', async () => {
      const user = await signUp();
      const first = { name: user.username, username: user.username };

      await run(
        () => as(http().patch('/auth/me'), user).send({ name: 'New Name' }),
        200,
      );
      await expectRow(AuditAction.UPDATE_PROFILE, {
        ...own(user),
        before: first,
        after: { ...first, name: 'New Name' },
      });

      await run(
        () => as(http().patch('/auth/me'), user).send({ name: 'New Name' }),
        200,
      );
      await expectNothing();

      await run(() => as(http().delete('/auth/me/avatar'), user), 200);
      await expectNothing();

      await run(
        () =>
          as(http().put('/auth/me/avatar'), user).attach(
            'avatar',
            PNG,
            'a.png',
          ),
        200,
      );
      const avatar = await avatarOf(user.id);
      await expectRow(AuditAction.UPDATE_AVATAR, {
        ...own(user),
        before: null,
        after: { avatar },
      });

      await run(() => as(http().delete('/auth/me/avatar'), user), 200);
      await expectRow(AuditAction.DELETE_AVATAR, {
        ...own(user),
        before: { avatar },
        after: null,
      });
    });

    it('records a password change without any content', async () => {
      const user = await signUp();

      const res = await run(
        () =>
          as(http().post('/auth/change-password'), user)
            .set('X-Auth-Transport', 'body')
            .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
        200,
      );
      secrets.add(res.body.accessToken).add(res.body.refreshToken);

      await expectRow(AuditAction.CHANGE_PASSWORD, {
        ...own(user),
        before: null,
        after: null,
      });
    });

    it('records an email change when confirmed, not when requested', async () => {
      const user = await signUp();
      const email = 'changed-address@example.com';

      await run(
        () =>
          as(http().post('/auth/change-email'), user).send({
            newEmail: email,
            currentPassword: PASSWORD,
          }),
        202,
      );
      await expectNothing();

      const token = linkToken(email, '/change-email');
      await run(
        () =>
          as(http().post('/auth/change-email/confirm'), user)
            .set('X-Auth-Transport', 'body')
            .send({ token }),
        200,
      );

      await expectRow(AuditAction.CHANGE_EMAIL, {
        ...own(user),
        before: { email: user.email },
        after: { email },
      });
    });

    it('records deleting the account with the name only', async () => {
      const user = await signUp();

      await run(
        () => as(http().delete('/auth/me'), user).send({ password: PASSWORD }),
        204,
      );

      await expectRow(AuditAction.DELETE_ACCOUNT, {
        ...own(user),
        before: { name: user.username },
        after: null,
      });
    });
  });

  describe('a deleted account', () => {
    it('leaves its email in no record, and every other record as it was', async () => {
      const { admin, company } = await side();
      const other = await side();
      const user = await signUp();
      const oldEmail = user.email;
      const email = 'forgotten@example.com';
      const guest = 'invited-by-them@example.com';
      const invite = (by: SignedUpUser, companyId: string, to: string) =>
        as(http().post('/users'), by, companyId)
          .send({ email: to, roleIds: [] })
          .expect(201);
      const [own] = await t.db
        .select({ id: memberships.companyId })
        .from(memberships)
        .where(eq(memberships.userId, user.id));
      await clear();

      await join(admin, company.id, user, []);
      await invite(user, own.id, guest);
      await as(http().post('/auth/change-email'), user)
        .send({ newEmail: email, currentPassword: PASSWORD })
        .expect(202);
      const changed = await as(http().post('/auth/change-email/confirm'), user)
        .set('X-Auth-Transport', 'body')
        .send({ token: linkToken(email, '/change-email') })
        .expect(200);
      const session = { token: changed.body.accessToken as string };
      await invite(other.admin, other.company.id, email);
      // The old address is free: this invitation is for whoever has it now.
      const reinvited = new Date();
      await invite(admin, company.id, oldEmail);
      const before = await logged();
      expect(before).toHaveLength(6);

      await as(http().delete('/auth/me'), session)
        .send({ password: 'not-the-password' })
        .expect(401);
      expect(await logged()).toEqual(before);

      await as(http().delete('/auth/me'), session)
        .send({ password: PASSWORD })
        .expect(204);

      const after = await logged();
      const blank = (data: unknown) =>
        data && { ...(data as object), email: null };
      const kept = before.filter(
        (row) =>
          row.action === 'INVITE_USER' &&
          (row.userId === user.id || row.createdAt >= reinvited),
      );
      expect(kept).toHaveLength(2);
      for (const row of before) {
        expect(
          after.find(({ id }) => id === row.id),
          row.action,
        ).toEqual(
          kept.includes(row)
            ? row
            : { ...row, before: blank(row.before), after: blank(row.after) },
        );
      }
      expect(after).toHaveLength(7);
      expect(JSON.stringify(after)).not.toContain(email);
    });

    const changeEmail = async (user: SignedUpUser, newEmail: string) => {
      await as(http().post('/auth/change-email'), user)
        .send({ newEmail, currentPassword: PASSWORD })
        .expect(202);
      const { body } = await as(http().post('/auth/change-email/confirm'), user)
        .set('X-Auth-Transport', 'body')
        .send({ token: linkToken(newEmail, '/change-email') })
        .expect(200);
      return { ...user, email: newEmail, token: body.accessToken as string };
    };

    const inviteTo = (by: SignedUpUser, companyId: string, email: string) =>
      as(http().post('/users'), by, companyId)
        .send({ email, roleIds: [] })
        .expect(201);

    const remove = (user: SignedUpUser) =>
      as(http().delete('/auth/me'), user)
        .send({ password: PASSWORD })
        .expect(204);

    it('leaves none of its earlier addresses, accepted or not', async () => {
      const x = await side();
      const y = await side();
      const early = 'before-signing-up@example.com';
      await clear();
      await inviteTo(y.admin, y.company.id, early);

      const user = await signUp();
      await inviteTo(x.admin, x.company.id, user.email);
      await as(
        http().delete(
          `/users/invitations/${await invitationOf(x.company.id, user.email)}`,
        ),
        x.admin,
        x.company.id,
      ).expect(204);
      await inviteTo(y.admin, y.company.id, user.email);
      const moved = await changeEmail(user, 'second-address@example.com');
      await inviteTo(x.admin, x.company.id, moved.email);
      const last = await changeEmail(moved, early);
      expect(await logged()).toHaveLength(7);

      await remove(last);

      const text = JSON.stringify(await logged());
      for (const email of [user.email, moved.email, early]) {
        expect(text).not.toContain(email);
      }
    });

    it('keeps the records of whoever held one of its addresses before or after', async () => {
      const { admin, company } = await side();
      const shared = 'shared-address@example.com';
      await clear();

      const first = await changeEmail(await signUp(), shared);
      await join(admin, company.id, first, []);
      await changeEmail(first, 'first-moved-on@example.com');
      const ofFirst = await logged();
      expect(ofFirst).toHaveLength(4);

      const second = await changeEmail(await signUp(), shared);
      await inviteTo(admin, company.id, shared);
      const gone = await changeEmail(second, 'second-moved-on@example.com');
      const ofSecond = (await logged()).slice(ofFirst.length);
      expect(ofSecond).toHaveLength(3);

      const third = await changeEmail(await signUp(), shared);
      const other = await side();
      await inviteTo(other.admin, other.company.id, shared);
      const all = await logged();

      await remove(gone);

      const after = await logged();
      const erased = new Set(ofSecond.map(({ id }) => id));
      for (const row of all) {
        const now = after.find(({ id }) => id === row.id)!;
        if (erased.has(row.id)) {
          expect(JSON.stringify(now), row.action).not.toContain('@');
        } else {
          expect(now, row.action).toEqual(row);
        }
      }
      expect(third.email).toBe(shared);
    });

    // The cancellation may come after the address changed hands.
    it('treats a cancelled invitation as of when it was sent', async () => {
      const { admin, company } = await side();
      const address = 'cancelled-later@example.com';
      const cancel = async () =>
        as(
          http().delete(
            `/users/invitations/${await invitationOf(company.id, address)}`,
          ),
          admin,
          company.id,
        ).expect(204);
      const cancelled = async () =>
        (await logged()).filter(({ action }) => action === 'CANCEL_INVITATION');
      await clear();

      const first = await changeEmail(await signUp(), address);
      await inviteTo(admin, company.id, address);
      const gone = await changeEmail(first, 'cancelled-moved-on@example.com');
      const second = await changeEmail(await signUp(), address);
      await cancel();
      const [row] = await cancelled();

      await remove(second);
      expect(await cancelled()).toEqual([row]);

      await remove(gone);
      expect(await cancelled()).toEqual([
        { ...row, before: { email: null, roles: [] } },
      ]);
    });
  });

  it('has recorded every action of the catalog, and no password, hash or token', async () => {
    await logged();
    const stored = await t.db.select({ password: users.password }).from(users);
    for (const { password } of stored) if (password) secrets.add(password);

    expect([...new Set(seen.map((row) => row.action))].sort()).toEqual(
      Object.keys(AUDIT_DESCRIPTIONS).sort(),
    );

    const text = JSON.stringify(seen);
    for (const secret of secrets) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/"\w*(password|token|hash)\w*":|\$scrypt/i);
  });

  it('answers and saves as usual when the record cannot be written', async () => {
    const { admin, company } = await side();
    const member = await signUp();
    await join(admin, company.id, member, []);
    await clear();
    const insert = vi
      .spyOn(t.app.get(AuditRepository, { strict: false }), 'insert')
      .mockRejectedValue(new Error('no database'));

    const role = await as(http().post('/roles'), admin, company.id)
      .send({
        name: 'Unrecorded',
        permissions: ALL_COMPANY_PERMISSIONS.slice(0, 1),
      })
      .expect(201);
    const off = await as(
      http().post(`/users/${member.id}/deactivate`),
      admin,
      company.id,
    ).expect(200);

    expect(role.body).toMatchObject({ name: 'Unrecorded', memberCount: 0 });
    expect(off.body).toMatchObject({ userId: member.id, status: 'disabled' });
    await expectNothing();
    expect(insert).toHaveBeenCalledTimes(2);
    const [membership] = await t.db
      .select({ status: memberships.status })
      .from(memberships)
      .where(
        and(
          eq(memberships.companyId, company.id),
          eq(memberships.userId, member.id),
        ),
      );
    expect(membership.status).toBe('disabled');
    expect(
      await t.db.select().from(roles).where(eq(roles.id, role.body.id)),
    ).toHaveLength(1);
  });
});
