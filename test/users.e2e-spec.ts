import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { and, asc, desc, eq, ne, type SQL, sql } from 'drizzle-orm';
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
import { walkPages } from './support/pagination.js';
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

  // The member ids in the order GET /users promises for `sort`: the field
  // (name and email ignoring case), then the user id, both in its direction.
  const memberIds = async (sort: string, where?: SQL) => {
    const by = sort.startsWith('-') ? desc : asc;
    const field = sort.replace('-', '');
    const key =
      field === 'name'
        ? sql`lower(${users.name})`
        : field === 'email'
          ? sql`lower(${users.email})`
          : memberships.createdAt;
    return (
      await db
        .select({ userId: memberships.userId })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.companyId, companyId),
            ne(memberships.status, 'invited'),
            where,
          ),
        )
        .orderBy(by(key), by(memberships.userId))
    ).map((row) => row.userId);
  };

  beforeAll(async () => {
    ({ app, db, mailbox, close } = await createTestApp());
    owner = await signUp('owner');
    companyId = (
      await http().get('/companies/mine').set('Authorization', `Bearer ${owner.token}`).expect(200)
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
    it('lists the members with their status and roles, newest first', async () => {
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
        bound: false,
      });
      expect(byId[manager.id]).toMatchObject({
        status: 'active',
        roles: [{ id: managersId, name: 'Managers' }],
        isAdmin: false,
      });
      // email-change-invitations L6: invitations live under /users/invitations.
      expect(byId[invited.id]).toBeUndefined();
      // The platform admin is not a member.
      expect(byId[root.id]).toBeUndefined();
      const ids = body.items.map((m: { userId: string }) => m.userId);
      const newestFirst = await memberIds('-createdAt');
      expect(ids).toEqual(newestFirst);

      const first = await as(http().get('/users?limit=2'), editor).expect(200);
      expect(first.body.items).toHaveLength(2);
      expect(first.body.nextCursor).toBe(first.body.items[1].userId);
      const second = await as(
        http().get(`/users?limit=2&after=${first.body.nextCursor}`),
        editor,
      ).expect(200);
      expect(second.body.items.map((m: { userId: string }) => m.userId)).toEqual(
        newestFirst.slice(2, 4),
      );
    });

    it('jumps to a page with `page`, and gives the total of the filtered list', async () => {
      const all = (
        await as(http().get('/users?limit=100'), editor).expect(200)
      ).body as { items: { userId: string }[]; total: number };
      const ids = all.items.map((m) => m.userId);
      expect(all.total).toBe(ids.length);
      expect(ids.length).toBeGreaterThan(3);

      const second = await as(http().get('/users?limit=2&page=2'), editor).expect(200);
      expect(second.body.items.map((m: { userId: string }) => m.userId)).toEqual(
        ids.slice(2, 4),
      );
      expect(second.body.total).toBe(ids.length);

      const searched = await as(
        http().get('/users').query({ q: 'MANAGER', page: 1 }),
        editor,
      ).expect(200);
      expect(searched.body.total).toBe(1);

      const both = await as(
        http().get(`/users?page=1&after=${ids[0]}`),
        editor,
      ).expect(400);
      expect(both.body.code).toBe('pagination_conflict');
      await as(http().get('/users?page=0'), editor).expect(400);
    });

    it('filters by status and searches name, email and username ignoring case', async () => {
      await as(http().get('/users?status=invited'), editor).expect(400);
      const disabled = await as(http().get('/users?status=active'), editor).expect(200);
      expect(disabled.body.items.length).toBeGreaterThan(0);
      expect(disabled.body.items.every((m: { status: string }) => m.status === 'active')).toBe(true);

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

    it('rejects a query parameter the route does not declare', async () => {
      const { body } = await as(http().get('/users?_=1'), editor).expect(400);
      expect(body.message).toEqual(['property _ should not exist']);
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
        bound: false,
      });
      const outsider = await signUp('outsider');
      // An invited account is not a member until it accepts.
      const invited = await signUp('invited_read');
      await invite(owner, invited.email).expect(201);
      for (const id of [UNKNOWN_USER, outsider.id, root.id, invited.id]) {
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
      // frontend-readiness T6: the invitation created the account, so the
      // member cannot leave the company.
      expect(await member({ id: me.body.id } as SignedUpUser)).toEqual({
        userId: me.body.id,
        email: 'new.person@example.com',
        name: me.body.name,
        username: me.body.username,
        status: 'active',
        roles: [{ id: editorsId, name: 'Editors' }],
        isAdmin: false,
        bound: true,
      });
      const listed = await as(http().get('/users').query({ q: 'new.person@' }), owner).expect(200);
      expect(listed.body.items.map((m: { bound: boolean }) => m.bound)).toEqual([true]);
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
        await http().get('/companies/mine').set('Authorization', `Bearer ${other.token}`)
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
        await http().get('/companies/mine').set('Authorization', `Bearer ${other.token}`)
      ).body[0].id as string;
      const foreignRole = (await as(http().get('/roles'), other, otherCompany)).body[0].id as string;
      const invited = await signUp('invited_roles');
      await invite(owner, invited.email).expect(201);
      const before = await rows();

      expect((await put(owner, editor, [foreignRole]).expect(400)).body.code).toBe('invalid_roles');
      expect((await put(owner, editor, [UNKNOWN_USER]).expect(400)).body.code).toBe('invalid_roles');
      await put(owner, editor, ['nope']).expect(400);
      await as(http().put(`/users/${editor.id}/roles`), owner).send({}).expect(400);
      expect((await put(owner, invited, [editorsId]).expect(404)).body).toEqual(MEMBER_NOT_FOUND);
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
        await http().get('/companies/mine').set('Authorization', `Bearer ${target.token}`)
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
      expect((await deactivate(owner, invited).expect(404)).body).toEqual(MEMBER_NOT_FOUND);
      expect((await reactivate(owner, invited).expect(404)).body).toEqual(MEMBER_NOT_FOUND);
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
      expect((await as(http().post(`/users/${invited.id}/password-reset`), owner).expect(404)).body).toEqual(
        MEMBER_NOT_FOUND,
      );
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
        await helpers.http().get('/companies/mine').set('Authorization', `Bearer ${admin.token}`)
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
        await http().get('/companies/mine').set('Authorization', `Bearer ${first.token}`)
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

  // frontend-readiness S4 (T5): newest first by default, `sort` by the
  // membership's createdAt, the name or the email, `q` and `status` as before;
  // `after` stays the user id of the last member.
  describe('GET /users sort and search', () => {
    const list = (query: Record<string, string | number>, by = editor) =>
      as(http().get('/users').query(query), by);

    beforeAll(async () => {
      for (const [user, name] of [
        [manager, 'Zed Manager'],
        [deputy, 'aaron Deputy'],
        [editor, 'Mia Editor'],
      ] as const) {
        await http()
          .patch('/auth/me')
          .set('Authorization', `Bearer ${user.token}`)
          .send({ name })
          .expect(200);
      }
    });

    it('lists newest first by default: the member who joined last is on top', async () => {
      const latest = await join('latest_sort', [editorsId]);

      const { body } = await list({ limit: 1 }).expect(200);

      expect(body.items).toEqual([
        {
          userId: latest.id,
          email: latest.email,
          name: latest.username,
          username: latest.username,
          status: 'active',
          roles: [{ id: editorsId, name: 'Editors' }],
          isAdmin: false,
          bound: false,
        },
      ]);
      expect(body.nextCursor).toBe(latest.id);
      expect(body.total).toBe((await memberIds('-createdAt')).length);
    });

    it.each(['createdAt', '-createdAt', 'name', '-name', 'email', '-email'])(
      'orders by sort=%s and walks every page by cursor without repeating or skipping',
      async (sort) => {
        const expected = await memberIds(sort);

        const walked = await walkPages<{ userId: string }>(
          (after) => list({ limit: 2, sort, ...(after ? { after } : {}) }),
          (m) => m.userId,
        );

        expect(walked.ids).toEqual(expected);
        expect(new Set(walked.ids).size).toBe(expected.length);
        expect(walked.pages).toBe(Math.ceil(expected.length / 2));
        expect(new Set(walked.totals)).toEqual(new Set([expected.length]));
      },
    );

    it('orders by name and email differently when they differ', async () => {
      const byName = await memberIds('name');

      expect(byName.indexOf(deputy.id)).toBe(0);
      expect(byName.indexOf(manager.id)).toBe(byName.length - 1);
      expect(await memberIds('email')).not.toEqual(byName);
    });

    it('jumps to a page with `page` in the sorted order', async () => {
      const expected = await memberIds('-email');

      const { body } = await list({ limit: 2, page: 2, sort: '-email' }).expect(200);

      expect(body.items.map((m: { userId: string }) => m.userId)).toEqual(expected.slice(2, 4));
      expect(body.nextCursor).toBe(expected[3]);
      expect(body.total).toBe(expected.length);
    });

    it('searches with q and filters by status in the sorted order, by cursor', async () => {
      const found = await list({ q: ' EDITOR ', sort: '-name', status: 'active' }).expect(200);
      expect(found.body.items.map((m: { userId: string }) => m.userId)).toContain(editor.id);
      expect(found.body.items.every((m: { name: string; email: string }) =>
        `${m.name} ${m.email}`.toLowerCase().includes('editor'),
      )).toBe(true);

      // Every member's email is @example.com: q keeps them all, status the active ones.
      const expected = await memberIds('name', eq(memberships.status, 'active'));
      const walked = await walkPages<{ userId: string }>(
        (after) =>
          list({ q: 'EXAMPLE.com', sort: 'name', status: 'active', limit: 2, ...(after ? { after } : {}) }),
        (m) => m.userId,
      );
      expect(walked.ids).toEqual(expected);
      expect(new Set(walked.totals)).toEqual(new Set([expected.length]));
    });

    it('rejects a field it does not sort by', async () => {
      for (const sort of ['username', 'status', '-userId']) {
        const { body } = await list({ sort }).expect(400);
        expect(body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: [
            'sort must be one of the following values: createdAt, -createdAt, name, -name, email, -email',
          ],
        });
      }
    });

    it('answers 400 invalid_cursor for an `after` that is not a member of the company', async () => {
      const invited = await signUp('invited_cursor');
      await invite(owner, invited.email).expect(201);

      for (const after of [UNKNOWN_USER, root.id, invited.id]) {
        const { body } = await list({ after, sort: 'name' }).expect(400);
        expect(body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: '`after` is not an item of this list',
          code: 'invalid_cursor',
        });
      }

      // A member left out by the filters still marks the position.
      const page = await list({ after: owner.id, q: 'nobody-matches' }).expect(200);
      expect(page.body).toEqual({ items: [], nextCursor: null, total: 0 });
    });
  });
});
