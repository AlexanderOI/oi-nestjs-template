import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { and, eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { ALL_COMPANY_PERMISSIONS } from '#/modules/authorization/permissions';
import { invitations, memberships, users } from '#/schema';
import {
  e2eHelpers,
  PASSWORD,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

// users-roles-crud S3 (members part), S4 (members of the company) and S5
// (last admin, no action on oneself).
describe('Company members (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  const UNKNOWN_USER = '00000000-0000-4000-8000-000000000000';
  const MEMBER_NOT_FOUND = {
    statusCode: 404,
    error: 'Not Found',
    message: 'Member not found',
  };
  const ESCALATION = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You can only grant, change or remove permissions you hold',
    code: 'permission_escalation',
  };
  const SELF = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You cannot do this to yourself: use /auth/me and /auth/change-password',
    code: 'self_action_forbidden',
  };
  const LAST_ADMIN = {
    statusCode: 409,
    error: 'Conflict',
    message: 'The company must keep at least one active Admin',
    code: 'last_admin',
  };
  const PENDING = {
    statusCode: 409,
    error: 'Conflict',
    message: 'This member has not accepted the invitation yet',
    code: 'invitation_pending',
  };

  // owner holds Admin (signed up: personal company). manager holds Managers
  // (users.*, roles.view), deputy holds Full (every company permission, but
  // not the Admin role), editor holds Editors (users.view).
  let owner: SignedUpUser;
  let companyId: string;
  let adminRoleId: string;
  let managersId: string;
  let fullId: string;
  let editorsId: string;
  let powerfulId: string;
  let manager: SignedUpUser;
  let deputy: SignedUpUser;
  let editor: SignedUpUser;
  let root: SignedUpUser;

  const as = (req: request.Test, user: SignedUpUser, company = companyId) =>
    req.set('Authorization', `Bearer ${user.token}`).set('X-Company-Id', company);

  const invite = (by: SignedUpUser, email: string, roleIds: string[] = [], company = companyId) =>
    as(http().post('/users'), by, company).send({ email, roleIds });

  const invitationToken = (to: string) => {
    const mail = mailbox.filter({ to }).filter((m) => m.subject.startsWith('You are invited')).at(-1);
    if (!mail) throw new Error(`No invitation to ${to}`);
    return mail.link('/accept-invitation').searchParams.get('token')!;
  };

  const accept = (user: SignedUpUser, token = invitationToken(user.email)) =>
    http()
      .post('/invitations/accept')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ token });

  // Signs up and joins the company through POST /users and the link.
  const join = async (username: string, roleIds: string[], by = owner, company = companyId) => {
    const user = await signUp(username);
    await invite(by, user.email, roleIds, company).expect(201);
    await accept(user).expect(200);
    return user;
  };

  const createRole = async (name: string, permissions: string[]) =>
    (await as(http().post('/roles'), owner).send({ name, permissions }).expect(201)).body.id as string;

  const status = async (userId: string, company = companyId) =>
    (
      await db
        .select({ status: memberships.status })
        .from(memberships)
        .where(and(eq(memberships.companyId, company), eq(memberships.userId, userId)))
    )[0]?.status ?? null;

  const member = (user: SignedUpUser, by = owner) =>
    as(http().get(`/users/${user.id}`), by).expect(200).then((res) => res.body);

  beforeAll(async () => {
    ({ app, db, mailbox, close } = await createTestApp());
    owner = await signUp('owner');
    companyId = (
      await http().get('/me/companies').set('Authorization', `Bearer ${owner.token}`).expect(200)
    ).body[0].id;
    adminRoleId = (await as(http().get('/roles'), owner).expect(200)).body[0].id;
    managersId = await createRole('Managers', [
      'users.view',
      'users.create',
      'users.edit',
      'users.delete',
      'roles.view',
    ]);
    fullId = await createRole('Full', ALL_COMPANY_PERMISSIONS);
    editorsId = await createRole('Editors', ['users.view']);
    powerfulId = await createRole('Powerful', ['company.edit']);
    manager = await join('manager', [managersId]);
    deputy = await join('deputy', [fullId]);
    editor = await join('editor', [editorsId]);
    root = await platformAdmin();
  });

  afterAll(() => close());

  describe('GET /users', () => {
    it('lists the members with their status and roles, paginated by user id', async () => {
      const invited = await signUp('invited_list');
      await invite(owner, invited.email, [editorsId]).expect(201);

      const { body } = await as(http().get('/users?limit=100'), editor).expect(200);

      expect(body.nextCursor).toBeNull();
      const byId = Object.fromEntries(body.items.map((m: { userId: string }) => [m.userId, m]));
      expect(byId[owner.id]).toEqual({
        userId: owner.id,
        email: owner.email,
        name: owner.username,
        username: owner.username,
        status: 'active',
        roles: [{ id: adminRoleId, name: 'Admin' }],
        isAdmin: true,
      });
      expect(byId[manager.id]).toMatchObject({
        status: 'active',
        roles: [{ id: managersId, name: 'Managers' }],
        isAdmin: false,
      });
      expect(byId[invited.id]).toMatchObject({ status: 'invited', roles: [] });
      // The platform admin is not a member.
      expect(byId[root.id]).toBeUndefined();
      const ids = body.items.map((m: { userId: string }) => m.userId);
      expect(ids).toEqual([...ids].sort((x: string, y: string) => (x < y ? -1 : 1)));

      const first = await as(http().get('/users?limit=2'), editor).expect(200);
      expect(first.body.items).toHaveLength(2);
      expect(first.body.nextCursor).toBe(first.body.items[1].userId);
      const second = await as(
        http().get(`/users?limit=2&after=${first.body.nextCursor}`),
        editor,
      ).expect(200);
      expect(second.body.items[0].userId > first.body.nextCursor).toBe(true);
    });

    it('filters by status and searches name, email and username ignoring case', async () => {
      const invited = await as(http().get('/users?status=invited'), editor).expect(200);
      expect(invited.body.items.length).toBeGreaterThan(0);
      expect(invited.body.items.every((m: { status: string }) => m.status === 'invited')).toBe(true);

      const search = async (q: string) =>
        (await as(http().get('/users').query({ q }), editor).expect(200)).body.items.map(
          (m: { userId: string }) => m.userId,
        );
      expect(await search('MANAGER')).toEqual([manager.id]);
      expect(await search('deputy@EXAMPLE')).toEqual([deputy.id]);
      // LIKE wildcards are literal.
      expect(await search('%')).toEqual([]);
      expect(await search('nobody-here')).toEqual([]);
    });

    it('validates the query, and needs users.view', async () => {
      await as(http().get('/users?status=gone'), editor).expect(400);
      await as(http().get('/users?limit=0'), editor).expect(400);
      await as(http().get('/users?after=nope'), editor).expect(400);
      const nobody = await join('no_view', []);
      await as(http().get('/users'), nobody).expect(403);
      await http().get('/users').set('Authorization', `Bearer ${editor.token}`).expect(400);
    });
  });

  describe('GET /users/:userId', () => {
    it('reads a member, and answers 404 for anyone else', async () => {
      expect(await member(editor, manager)).toEqual({
        userId: editor.id,
        email: editor.email,
        name: editor.username,
        username: editor.username,
        status: 'active',
        roles: [{ id: editorsId, name: 'Editors' }],
        isAdmin: false,
      });
      const outsider = await signUp('outsider');
      for (const id of [UNKNOWN_USER, outsider.id, root.id]) {
        expect((await as(http().get(`/users/${id}`), editor).expect(404)).body).toEqual(
          MEMBER_NOT_FOUND,
        );
      }
      await as(http().get('/users/not-a-uuid'), editor).expect(400);
    });
  });

  describe('POST /users', () => {
    it('invites a new email with roles; the link joins the company with them', async () => {
      const email = 'New.Person@Example.com';
      const res = await invite(manager, email, [editorsId]).expect(201);
      expect(res.body).toEqual({ email: 'new.person@example.com', expiresAt: expect.any(String) });

      const joined = await http()
        .post('/invitations/accept')
        .send({ token: invitationToken('new.person@example.com'), password: PASSWORD })
        .expect(200);
      const me = await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${joined.body.accessToken}`)
        .set('X-Company-Id', companyId)
        .expect(200);
      expect(me.body.roles).toEqual([{ id: editorsId, name: 'Editors' }]);
    });

    it('refuses roles the caller cannot grant, and the Admin role to non-Admins, creating nothing', async () => {
      const before = await rows();
      // Managers lack company.edit; Full holds every permission but not Admin.
      expect((await invite(manager, 'esc1@example.com', [powerfulId]).expect(403)).body).toEqual(ESCALATION);
      expect((await invite(manager, 'esc2@example.com', [adminRoleId]).expect(403)).body).toEqual(ESCALATION);
      expect((await invite(deputy, 'esc3@example.com', [adminRoleId]).expect(403)).body).toEqual(ESCALATION);
      expect(await rows()).toEqual(before);
      mailbox.assertNotSent({ to: 'esc1@example.com' });

      await invite(deputy, 'ok_deputy@example.com', [powerfulId]).expect(201);
      await invite(owner, 'ok_owner@example.com', [adminRoleId]).expect(201);
      // The platform admin is not a member, yet may grant the Admin role.
      await invite(root, 'ok_root@example.com', [adminRoleId]).expect(201);
    });

    it('refuses roles outside the company and a bad body, creating nothing', async () => {
      const other = await signUp('other_company');
      const otherCompany = (
        await http().get('/me/companies').set('Authorization', `Bearer ${other.token}`)
      ).body[0].id as string;
      const foreignRole = (await as(http().get('/roles'), other, otherCompany)).body[0].id as string;
      const before = await rows();

      for (const roleIds of [[foreignRole], [editorsId, UNKNOWN_USER]]) {
        expect((await invite(owner, 'roles@example.com', roleIds).expect(400)).body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Every role must belong to the company',
          code: 'invalid_roles',
        });
      }
      await as(http().post('/users'), owner).send({ email: 'bad', roleIds: [] }).expect(400);
      await as(http().post('/users'), owner).send({ email: 'a@example.com', roleIds: ['x'] }).expect(400);
      await as(http().post('/users'), owner).send({ email: 'a@example.com' }).expect(400);
      await invite(editor, 'editor_cannot@example.com').expect(403);

      expect(await rows()).toEqual(before);
    });

    it('answers 409 for an active member and tells to reactivate a disabled one', async () => {
      expect((await invite(owner, editor.email).expect(409)).body.code).toBe('already_member');

      const gone = await join('gone_invite', []);
      await as(http().post(`/users/${gone.id}/deactivate`), owner).expect(200);
      const before = await rows();
      expect((await invite(owner, gone.email).expect(409)).body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'This member is deactivated: reactivate them instead',
        code: 'member_disabled',
      });
      expect(await rows()).toEqual(before);
      await as(http().post(`/users/${gone.id}/reactivate`), owner).expect(200);
      expect(await status(gone.id)).toBe('active');
    });

    // Replacing a pending invitation removes the roles the new list drops.
    it('refuses dropping roles of a pending invitation the caller cannot grant, keeping it as it was', async () => {
      const email = 'pending_admin@example.com';
      await invite(owner, email, [adminRoleId, powerfulId]).expect(201);
      const token = invitationToken(email);
      const pending = () =>
        db
          .select()
          .from(invitations)
          .where(and(eq(invitations.companyId, companyId), eq(invitations.email, email)));
      const before = await rows();
      const row = await pending();

      expect((await invite(manager, email, []).expect(403)).body).toEqual(ESCALATION);
      expect((await invite(manager, email, [editorsId]).expect(403)).body).toEqual(ESCALATION);

      expect(await rows()).toEqual(before);
      expect(await pending()).toEqual(row);
      await http().post('/invitations/accept').send({ token, password: PASSWORD }).expect(200);
      // Back to one Admin, which the last-admin tests below rely on.
      const joined = (await as(http().get('/users').query({ q: email }), owner).expect(200)).body
        .items[0];
      expect(joined.roles).toEqual([
        { id: adminRoleId, name: 'Admin' },
        { id: powerfulId, name: 'Powerful' },
      ]);
      await as(http().put(`/users/${joined.userId}/roles`), owner).send({ roleIds: [] }).expect(200);
    });

    it('lets a caller replace a pending invitation whose roles it could grant', async () => {
      const email = 'pending_editor@example.com';
      await invite(owner, email, [editorsId]).expect(201);
      await invite(manager, email, []).expect(201);
    });

    it('compares role ids ignoring case; the same id twice is a bad body', async () => {
      await invite(owner, 'case_one@example.com', [editorsId.toUpperCase()]).expect(201);
      const before = await rows();
      await invite(owner, 'case_two@example.com', [editorsId, editorsId.toUpperCase()]).expect(400);
      expect(await rows()).toEqual(before);
      // The pending Editors written in upper case is kept, not dropped.
      const email = 'case_three@example.com';
      await invite(owner, email, [editorsId]).expect(201);
      await invite(manager, email, [editorsId.toUpperCase()]).expect(201);
    });
  });

  describe('POST /users/:userId/invitation', () => {
    it('sends a new link to an invited member; the previous one stops working', async () => {
      const invited = await signUp('resend_me');
      await invite(owner, invited.email, [editorsId]).expect(201);
      const first = invitationToken(invited.email);

      const res = await as(http().post(`/users/${invited.id}/invitation`), manager).expect(200);
      expect(res.body).toEqual({ email: invited.email, expiresAt: expect.any(String) });
      const second = invitationToken(invited.email);
      expect(second).not.toBe(first);

      expect((await accept(invited, first).expect(400)).body.code).toBe('invalid_invitation');
      await accept(invited, second).expect(200);
      expect((await member(invited)).roles).toEqual([{ id: editorsId, name: 'Editors' }]);
    });

    it('answers 409 not_invited when the invited member has no pending invitation left', async () => {
      const invited = await signUp('resend_no_row');
      await invite(owner, invited.email, [editorsId]).expect(201);
      await db
        .delete(invitations)
        .where(and(eq(invitations.companyId, companyId), eq(invitations.email, invited.email)));
      const before = await rows();
      const sent = mailbox.filter({ to: invited.email }).length;

      expect(
        (await as(http().post(`/users/${invited.id}/invitation`), owner).expect(409)).body.code,
      ).toBe('not_invited');
      expect(await rows()).toEqual(before);
      expect(mailbox.filter({ to: invited.email })).toHaveLength(sent);
    });

    it('refuses a member who is not invited, an unknown id, and roles the caller cannot grant', async () => {
      const before = await rows();
      expect((await as(http().post(`/users/${editor.id}/invitation`), owner).expect(409)).body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'This member has no pending invitation',
        code: 'not_invited',
      });
      expect(
        (await as(http().post(`/users/${UNKNOWN_USER}/invitation`), owner).expect(404)).body,
      ).toEqual(MEMBER_NOT_FOUND);
      const invited = await signUp('resend_admin');
      await invite(owner, invited.email, [adminRoleId]).expect(201);
      const sent = mailbox.filter({ to: invited.email }).length;
      const middle = await rows();
      expect(
        (await as(http().post(`/users/${invited.id}/invitation`), manager).expect(403)).body,
      ).toEqual(ESCALATION);
      expect(await rows()).toEqual(middle);
      expect(mailbox.filter({ to: invited.email })).toHaveLength(sent);
      expect(before.users).toBe(middle.users - 1);
    });
  });

  describe('PUT /users/:userId/roles', () => {
    const put = (by: SignedUpUser, target: { id: string }, roleIds: string[]) =>
      as(http().put(`/users/${target.id}/roles`), by).send({ roleIds });

    it('replaces the roles of a member', async () => {
      const target = await join('roles_target', [editorsId]);
      const { body } = await put(manager, target, [managersId]).expect(200);
      expect(body).toMatchObject({ userId: target.id, roles: [{ id: managersId, name: 'Managers' }] });
      // Takes effect on the next request.
      await as(http().get('/roles'), target).expect(200);
      expect((await put(owner, target, []).expect(200)).body.roles).toEqual([]);
    });

    it('refuses adding or removing a role the caller cannot grant, and Admin to non-Admins', async () => {
      const target = await join('esc_target', [powerfulId]);
      const before = await rows();
      // Removing Powerful (company.edit), which managers lack.
      expect((await put(manager, target, [editorsId]).expect(403)).body).toEqual(ESCALATION);
      // Adding it.
      expect((await put(manager, editor, [editorsId, powerfulId]).expect(403)).body).toEqual(ESCALATION);
      // Full holds every permission but not the Admin role.
      expect((await put(deputy, target, [powerfulId, adminRoleId]).expect(403)).body).toEqual(ESCALATION);
      await put(editor, target, []).expect(403);
      expect(await rows()).toEqual(before);
      expect((await member(target)).roles).toEqual([{ id: powerfulId, name: 'Powerful' }]);

      // Keeping a role the caller cannot grant is fine.
      await put(manager, target, [powerfulId, editorsId]).expect(200);
      await put(deputy, target, [editorsId]).expect(200);
      await put(owner, target, [adminRoleId]).expect(200);
      await put(root, target, []).expect(200);
    });

    it('compares role ids ignoring case; the same id twice is a bad body', async () => {
      const target = await join('case_target', [powerfulId]);
      // Powerful in upper case is kept, not removed and added again.
      const { body } = await put(manager, target, [powerfulId.toUpperCase(), editorsId.toUpperCase()]).expect(200);
      expect(body.roles).toEqual([
        { id: editorsId, name: 'Editors' },
        { id: powerfulId, name: 'Powerful' },
      ]);
      const before = await rows();
      await put(owner, target, [editorsId, editorsId.toUpperCase()]).expect(400);
      expect(await rows()).toEqual(before);
    });

    it('refuses roles of another company or unknown ones, a bad body, and invited members', async () => {
      const other = await signUp('other_roles');
      const otherCompany = (
        await http().get('/me/companies').set('Authorization', `Bearer ${other.token}`)
      ).body[0].id as string;
      const foreignRole = (await as(http().get('/roles'), other, otherCompany)).body[0].id as string;
      const invited = await signUp('invited_roles');
      await invite(owner, invited.email).expect(201);
      const before = await rows();

      expect((await put(owner, editor, [foreignRole]).expect(400)).body.code).toBe('invalid_roles');
      expect((await put(owner, editor, [UNKNOWN_USER]).expect(400)).body.code).toBe('invalid_roles');
      await put(owner, editor, ['nope']).expect(400);
      await as(http().put(`/users/${editor.id}/roles`), owner).send({}).expect(400);
      expect((await put(owner, invited, [editorsId]).expect(409)).body).toEqual(PENDING);
      expect((await put(owner, { id: UNKNOWN_USER }, []).expect(404)).body).toEqual(MEMBER_NOT_FOUND);

      expect(await rows()).toEqual(before);
    });

    it('refuses acting on oneself and removing the last active Admin', async () => {
      const before = await rows();
      expect((await put(owner, owner, []).expect(403)).body).toEqual(SELF);
      expect((await put(manager, manager, []).expect(403)).body).toEqual(SELF);
      expect((await put(root, owner, [fullId]).expect(409)).body).toEqual(LAST_ADMIN);
      expect(await rows()).toEqual(before);
      expect((await member(owner, editor)).isAdmin).toBe(true);
    });
  });

  describe('deactivate and reactivate', () => {
    const deactivate = (by: SignedUpUser, target: { id: string }) =>
      as(http().post(`/users/${target.id}/deactivate`), by);
    const reactivate = (by: SignedUpUser, target: { id: string }) =>
      as(http().post(`/users/${target.id}/reactivate`), by);

    it('cuts access to this company at once, and only to it; reactivating gives it back', async () => {
      const target = await join('deactivate_me', [editorsId]);
      const personal = (
        await http().get('/me/companies').set('Authorization', `Bearer ${target.token}`)
      ).body.find((c: { id: string }) => c.id !== companyId).id as string;
      const [{ tokenVersion }] = await db
        .select({ tokenVersion: users.tokenVersion })
        .from(users)
        .where(eq(users.id, target.id));

      const { body } = await deactivate(manager, target).expect(200);
      expect(body).toMatchObject({ userId: target.id, status: 'disabled', roles: [{ id: editorsId, name: 'Editors' }] });
      expect((await as(http().get('/users'), target).expect(403)).body.code).toBe('not_a_member');
      // Its other company and the account still work: no global sign-out.
      await as(http().get('/auth/me'), target, personal).expect(200);
      const [after] = await db
        .select({ tokenVersion: users.tokenVersion })
        .from(users)
        .where(eq(users.id, target.id));
      expect(after.tokenVersion).toBe(tokenVersion);
      // Idempotent.
      await deactivate(manager, target).expect(200);

      expect((await reactivate(manager, target).expect(200)).body.status).toBe('active');
      await as(http().get('/users'), target).expect(200);
      await reactivate(manager, target).expect(200);
    });

    it('refuses oneself, the last Admin, invited members, missing rights and escalation, changing nothing', async () => {
      const invited = await signUp('invited_deactivate');
      await invite(owner, invited.email).expect(201);
      const holder = await join('powerful_holder', [powerfulId]);
      const before = await rows();

      expect((await deactivate(owner, owner).expect(403)).body).toEqual(SELF);
      expect((await reactivate(manager, manager).expect(403)).body).toEqual(SELF);
      expect((await deactivate(root, owner).expect(409)).body).toEqual(LAST_ADMIN);
      expect((await deactivate(owner, invited).expect(409)).body).toEqual(PENDING);
      expect((await reactivate(owner, invited).expect(409)).body).toEqual(PENDING);
      expect((await deactivate(owner, { id: UNKNOWN_USER }).expect(404)).body).toEqual(MEMBER_NOT_FOUND);
      // A member holding what the caller cannot grant, or the Admin role.
      expect((await deactivate(manager, holder).expect(403)).body).toEqual(ESCALATION);
      expect((await deactivate(deputy, owner).expect(403)).body).toEqual(ESCALATION);
      await deactivate(editor, holder).expect(403);

      expect(await rows()).toEqual(before);
      expect(await status(owner.id)).toBe('active');
      expect(await status(holder.id)).toBe('active');
      expect(await status(invited.id)).toBe('invited');
    });

    it('needs users.delete to deactivate and users.edit to reactivate', async () => {
      const deleter = await createRole('Deleters', ['users.delete']);
      const editors2 = await createRole('UserEditors', ['users.edit']);
      const d = await join('only_delete', [deleter]);
      const e = await join('only_edit', [editors2]);
      const target = await join('perm_target', []);

      await reactivate(d, target).expect(403);
      await deactivate(e, target).expect(403);
      await deactivate(d, target).expect(200);
      await reactivate(e, target).expect(200);
    });
  });

  describe('POST /users/:userId/password-reset', () => {
    it("sends the reset link to the member's own email", async () => {
      const target = await join('reset_me', [editorsId]);
      await as(http().post(`/users/${target.id}/password-reset`), manager).expect(202);

      const mail = await vi.waitFor(() =>
        mailbox.assertSent({ to: target.email, subject: 'Reset your password' }),
      );
      const token = mail.link('/reset-password').searchParams.get('token')!;
      await http().post('/auth/reset-password').send({ token, password: 'brand-new-123' }).expect(204);
      await http().post('/auth/sign-in').send({ email: target.email, password: 'brand-new-123' }).expect(200);
    });

    it('refuses oneself, invited members, unknown ids and missing users.edit', async () => {
      const invited = await signUp('invited_reset');
      await invite(owner, invited.email).expect(201);
      const sent = mailbox.filter({ to: invited.email }).length;

      expect((await as(http().post(`/users/${owner.id}/password-reset`), owner).expect(403)).body).toEqual(SELF);
      expect((await as(http().post(`/users/${invited.id}/password-reset`), owner).expect(409)).body).toEqual(PENDING);
      expect(
        (await as(http().post(`/users/${UNKNOWN_USER}/password-reset`), owner).expect(404)).body,
      ).toEqual(MEMBER_NOT_FOUND);
      await as(http().post(`/users/${manager.id}/password-reset`), editor).expect(403);

      // A member holding what the caller cannot grant, or the Admin role.
      const holder = await join('reset_holder', [powerfulId]);
      expect(
        (await as(http().post(`/users/${holder.id}/password-reset`), manager).expect(403)).body,
      ).toEqual(ESCALATION);
      expect(
        (await as(http().post(`/users/${owner.id}/password-reset`), manager).expect(403)).body,
      ).toEqual(ESCALATION);
      await new Promise((resolve) => setTimeout(resolve, 50));
      mailbox.assertNotSent({ to: holder.email, subject: 'Reset your password' });
      mailbox.assertNotSent({ to: owner.email, subject: 'Reset your password' });

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mailbox.filter({ to: invited.email })).toHaveLength(sent);
    });
  });

  describe('POST /users/:userId/password-reset rate limit', () => {
    let limited: TestApp;
    const helpers = e2eHelpers(() => limited);

    afterAll(() => limited.close());

    it('allows 3 per hour per caller, like forgot-password', { timeout: 20_000 }, async () => {
      limited = await createTestApp({ rateLimit: true });
      const admin = await helpers.signUp('limit_owner');
      const company = (
        await helpers.http().get('/me/companies').set('Authorization', `Bearer ${admin.token}`)
      ).body[0].id as string;
      const target = await helpers.signUp('limit_target');
      const send = (path: string, body?: object) =>
        helpers
          .http()
          .post(path)
          .set('Authorization', `Bearer ${admin.token}`)
          .set('X-Company-Id', company)
          .send(body);
      await send('/users', { email: target.email, roleIds: [] }).expect(201);
      const token = limited.mailbox
        .filter({ to: target.email })
        .at(-1)!
        .link('/accept-invitation')
        .searchParams.get('token')!;
      await helpers
        .http()
        .post('/invitations/accept')
        .set('Authorization', `Bearer ${target.token}`)
        .send({ token })
        .expect(200);

      for (let i = 0; i < 3; i++) await send(`/users/${target.id}/password-reset`).expect(202);
      await send(`/users/${target.id}/password-reset`).expect(429);
    });
  });

  describe('two Admins demoting each other at once', () => {
    it('lets exactly one succeed, for roles and for deactivation', async () => {
      const first = await signUp('race_one');
      const raceCompany = (
        await http().get('/me/companies').set('Authorization', `Bearer ${first.token}`)
      ).body[0].id as string;
      const raceAdmin = (await as(http().get('/roles'), first, raceCompany)).body[0].id as string;
      const second = await join('race_two', [raceAdmin], first, raceCompany);
      const admins = async () =>
        (await as(http().get('/users'), root, raceCompany).expect(200)).body.items.filter(
          (m: { isAdmin: boolean; status: string }) => m.isAdmin && m.status === 'active',
        ).length;

      const demote = await Promise.all([
        as(http().put(`/users/${second.id}/roles`), first, raceCompany).send({ roleIds: [] }),
        as(http().put(`/users/${first.id}/roles`), second, raceCompany).send({ roleIds: [] }),
      ]);
      expect(demote.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
      // The loser either hit the last-admin check or lost its rights first.
      for (const r of demote.filter((r) => r.status !== 200)) {
        expect([403, 409]).toContain(r.status);
      }
      expect(await admins()).toBe(1);

      // Give the Admin role back, then both deactivate each other.
      const [winner, loser] = demote[0].status === 200 ? [first, second] : [second, first];
      await as(http().put(`/users/${loser.id}/roles`), winner, raceCompany)
        .send({ roleIds: [raceAdmin] })
        .expect(200);
      expect(await admins()).toBe(2);
      const off = await Promise.all([
        as(http().post(`/users/${second.id}/deactivate`), first, raceCompany),
        as(http().post(`/users/${first.id}/deactivate`), second, raceCompany),
      ]);
      expect(off.map((r) => r.status).filter((s) => s === 200)).toHaveLength(1);
      expect(await admins()).toBe(1);
    });
  });
});
