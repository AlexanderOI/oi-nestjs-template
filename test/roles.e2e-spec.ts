import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { ALL_COMPANY_PERMISSIONS } from '#/modules/authorization/permissions';
import { InvitationService } from '#/modules/invitation/invitation.service';
import { membershipRoles, rolePermissions, roles } from '#/schema';
import {
  e2eHelpers,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

// users-roles-crud S1 (GET /permissions), S2 (roles CRUD) and S3 for roles
// (nobody grants, changes or deletes permissions they do not hold).
describe('Permissions and roles (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  const UNKNOWN_ROLE = '00000000-0000-4000-8000-000000000000';
  const ROLE_NOT_FOUND = {
    statusCode: 404,
    error: 'Not Found',
    message: 'Role not found',
  };
  const ESCALATION = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You can only grant, change or remove permissions you hold',
    code: 'permission_escalation',
  };
  const READONLY = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'The Admin role cannot be changed or deleted',
    code: 'system_role_readonly',
  };
  const NAME_TAKEN = {
    statusCode: 409,
    error: 'Conflict',
    message: 'A role with this name already exists',
    code: 'role_name_taken',
  };

  // The owner signed up, so it holds the Admin role of its personal company.
  let owner: SignedUpUser;
  let companyId: string;
  let adminRoleId: string;
  // A member whose only role ("Role managers") holds roles.* and users.view.
  let manager: SignedUpUser;
  // A member with only roles.view.
  let viewer: SignedUpUser;

  const as = (req: request.Test, user: SignedUpUser, company = companyId) =>
    req.set('Authorization', `Bearer ${user.token}`).set('X-Company-Id', company);

  const createRole = (user: SignedUpUser, body: object) =>
    as(http().post('/roles'), user).send(body);

  const invitationToken = (to: string) => {
    const mail = mailbox.filter({ to }).at(-1);
    if (!mail) throw new Error(`No email to ${to}`);
    return mail.link('/accept-invitation').searchParams.get('token')!;
  };

  // Joins the company with the given role, through an accepted invitation.
  const member = async (username: string, roleId: string) => {
    const user = await signUp(username);
    await app.get(InvitationService).invite(companyId, user.email, owner.id, [roleId]);
    await http()
      .post('/invitations/accept')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ token: invitationToken(user.email) })
      .expect(200);
    return user;
  };

  const storedPermissions = async (roleId: string) =>
    (
      await db
        .select({ permission: rolePermissions.permission })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, roleId))
    )
      .map((row) => row.permission)
      .sort();

  const storedRole = async (roleId: string) =>
    (
      await db
        .select({ name: roles.name, description: roles.description })
        .from(roles)
        .where(eq(roles.id, roleId))
    )[0] ?? null;

  beforeAll(async () => {
    ({ app, db, mailbox, close } = await createTestApp());
    owner = await signUp('owner');
    const mine = await http()
      .get('/companies/mine')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    companyId = mine.body[0].id;
    const list = await as(http().get('/roles'), owner).expect(200);
    adminRoleId = list.body[0].id;

    const managers = await createRole(owner, {
      name: 'Role managers',
      permissions: ['roles.view', 'roles.create', 'roles.edit', 'roles.delete', 'users.view'],
    }).expect(201);
    manager = await member('manager', managers.body.id);
    const viewers = await createRole(owner, {
      name: 'Viewers',
      permissions: ['roles.view'],
    }).expect(201);
    viewer = await member('viewer', viewers.body.id);
  });

  afterAll(() => close());

  describe('S1: GET /permissions', () => {
    it('lists the company catalog grouped by module, with labels', async () => {
      const { body } = await as(http().get('/permissions'), viewer).expect(200);

      expect(body).toEqual([
        {
          module: 'company',
          label: 'Company',
          permissions: [{ key: 'company.edit', label: 'Edit the company' }],
        },
        {
          module: 'users',
          label: 'Users',
          permissions: [
            { key: 'users.view', label: 'View users' },
            { key: 'users.create', label: 'Invite users' },
            { key: 'users.edit', label: 'Edit users' },
            { key: 'users.delete', label: 'Deactivate users' },
          ],
        },
        {
          module: 'roles',
          label: 'Roles',
          permissions: [
            { key: 'roles.view', label: 'View roles' },
            { key: 'roles.create', label: 'Create roles' },
            { key: 'roles.edit', label: 'Edit roles' },
            { key: 'roles.delete', label: 'Delete roles' },
          ],
        },
      ]);
      // Platform permissions are never listed.
      expect(JSON.stringify(body)).not.toContain('companies.');
    });

    it('needs roles.view, a company and a token', async () => {
      const outsider = await signUp('perm_outsider');
      const noRoles = await member('perm_norole', (
        await createRole(owner, { name: 'Users only', permissions: ['users.view'] }).expect(201)
      ).body.id);

      await as(http().get('/permissions'), noRoles).expect(403);
      expect((await as(http().get('/permissions'), outsider).expect(403)).body.code).toBe(
        'not_a_member',
      );
      expect(
        (
          await http()
            .get('/permissions')
            .set('Authorization', `Bearer ${viewer.token}`)
            .expect(400)
        ).body.code,
      ).toBe('company_required');
      await http().get('/permissions').expect(401);
    });

    it('has no route that writes permissions', async () => {
      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        await as(http()[method]('/permissions'), owner).expect(404);
      }
    });
  });

  describe('S2: GET /roles and GET /roles/:id', () => {
    it('lists the Admin role first, with the whole catalog, then the rest by name', async () => {
      const { body } = await as(http().get('/roles'), viewer).expect(200);

      expect(body[0]).toEqual({
        id: adminRoleId,
        name: 'Admin',
        description: 'Every company permission',
        isSystem: true,
        permissions: ALL_COMPANY_PERMISSIONS,
        memberCount: 1,
      });
      const names = (body as { name: string }[]).slice(1).map((r) => r.name);
      expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y)));
      expect(body).toContainEqual({
        id: expect.any(String),
        name: 'Role managers',
        description: '',
        isSystem: false,
        // In catalog order, whatever order they were sent in.
        permissions: ['users.view', 'roles.view', 'roles.create', 'roles.edit', 'roles.delete'],
        memberCount: 1,
      });
    });

    it('reads one role in the same shape, and 404s an unknown id', async () => {
      const { body: list } = await as(http().get('/roles'), owner).expect(200);
      for (const role of list) {
        expect((await as(http().get(`/roles/${role.id}`), viewer).expect(200)).body).toEqual(role);
      }

      expect((await as(http().get(`/roles/${UNKNOWN_ROLE}`), viewer).expect(404)).body).toEqual(
        ROLE_NOT_FOUND,
      );
      expect((await as(http().get('/roles/not-a-uuid'), viewer).expect(400)).body.statusCode).toBe(
        400,
      );
    });

    it('needs roles.view', async () => {
      const noRoles = await member('list_norole', (
        await createRole(owner, { name: 'List nothing', permissions: [] }).expect(201)
      ).body.id);

      await as(http().get('/roles'), noRoles).expect(403);
      await as(http().get(`/roles/${adminRoleId}`), noRoles).expect(403);
    });
  });

  describe('S2: POST /roles', () => {
    it('creates a role with trimmed name, description and permissions', async () => {
      const before = await rows();

      const { body } = await createRole(owner, {
        name: '  Accountants  ',
        description: '  Reads users  ',
        permissions: ['users.view', 'company.edit'],
      }).expect(201);

      expect(body).toEqual({
        id: expect.any(String),
        name: 'Accountants',
        description: 'Reads users',
        isSystem: false,
        permissions: ['company.edit', 'users.view'],
        memberCount: 0,
      });
      expect(await rows()).toEqual({
        ...before,
        roles: before.roles + 1,
        rolePermissions: before.rolePermissions + 2,
      });
      expect((await as(http().get(`/roles/${body.id}`), owner).expect(200)).body).toEqual(body);
    });

    it('accepts a role without permissions or description', async () => {
      const { body } = await createRole(owner, { name: 'Empty', permissions: [] }).expect(201);
      expect(body).toMatchObject({ name: 'Empty', description: '', permissions: [] });
    });

    it('refuses a taken name, case-insensitively, the Admin role included', async () => {
      await createRole(owner, { name: 'Support', permissions: [] }).expect(201);
      const before = await rows();

      for (const name of ['Support', 'support', ' SUPPORT ', 'admin', 'ADMIN']) {
        const res = await createRole(owner, { name, permissions: [] }).expect(409);
        expect(res.body).toEqual(NAME_TAKEN);
      }

      expect(await rows()).toEqual(before);
    });

    it('refuses an invalid body, creating nothing', async () => {
      const before = await rows();
      const bodies = [
        { permissions: [] },
        { name: '   ', permissions: [] },
        { name: 'x'.repeat(51), permissions: [] },
        { name: 'Long description', description: 'x'.repeat(201), permissions: [] },
        { name: 'Null description', description: null, permissions: [] },
        { name: 'No permissions' },
        { name: 'Not a list', permissions: 'users.view' },
        { name: 'Platform', permissions: ['companies.view'] },
        { name: 'Unknown', permissions: ['users.view', 'invoices.view'] },
        { name: 'Repeated', permissions: ['users.view', 'users.view'] },
      ];

      for (const body of bodies) {
        const res = await createRole(owner, body);
        expect({ body, status: res.status }).toEqual({ body, status: 400 });
      }

      expect(await rows()).toEqual(before);
      // The longest valid values pass.
      await createRole(owner, {
        name: 'x'.repeat(50),
        description: 'y'.repeat(200),
        permissions: [],
      }).expect(201);
    });

    it('says which permissions are not in the catalog', async () => {
      const { body } = await createRole(owner, {
        name: 'Platform',
        permissions: ['companies.view'],
      }).expect(400);
      expect(body.message).toContain(
        'each value in permissions must be a company permission (see GET /permissions)',
      );
    });

    it('needs roles.create', async () => {
      const before = await rows();
      await createRole(viewer, { name: 'Nope', permissions: [] }).expect(403);
      expect(await rows()).toEqual(before);
    });
  });

  describe('S2: PATCH /roles/:id', () => {
    it('renames, describes and replaces the permissions', async () => {
      const { body: role } = await createRole(owner, {
        name: 'Editors',
        permissions: ['users.view', 'users.edit'],
      }).expect(201);

      const { body } = await as(http().patch(`/roles/${role.id}`), owner)
        .send({ name: ' Senior editors ', description: 'Edit', permissions: ['roles.view'] })
        .expect(200);

      expect(body).toEqual({
        ...role,
        name: 'Senior editors',
        description: 'Edit',
        permissions: ['roles.view'],
      });
      expect(await storedPermissions(role.id)).toEqual(['roles.view']);
      expect((await as(http().get(`/roles/${role.id}`), owner).expect(200)).body).toEqual(body);
    });

    it('changes only the fields sent, and may change the case of its own name', async () => {
      const { body: role } = await createRole(owner, {
        name: 'auditors',
        description: 'Keep me',
        permissions: ['users.view'],
      }).expect(201);

      const { body } = await as(http().patch(`/roles/${role.id}`), owner)
        .send({ name: 'Auditors' })
        .expect(200);
      expect(body).toEqual({ ...role, name: 'Auditors' });

      const cleared = await as(http().patch(`/roles/${role.id}`), owner)
        .send({ permissions: [] })
        .expect(200);
      expect(cleared.body).toEqual({ ...role, name: 'Auditors', permissions: [] });
      await as(http().patch(`/roles/${role.id}`), owner).send({}).expect(200);
      expect(await storedRole(role.id)).toEqual({ name: 'Auditors', description: 'Keep me' });
    });

    it("refuses another role's name and an invalid body, changing nothing", async () => {
      const { body: role } = await createRole(owner, {
        name: 'Renamed later',
        permissions: ['users.view'],
      }).expect(201);
      const before = await rows();

      for (const name of ['Role managers', 'role MANAGERS', 'Admin']) {
        const res = await as(http().patch(`/roles/${role.id}`), owner).send({ name }).expect(409);
        expect(res.body).toEqual(NAME_TAKEN);
      }
      for (const body of [
        { name: '' },
        { name: null },
        { description: null },
        { permissions: null },
        { permissions: ['companies.edit'] },
      ]) {
        const res = await as(http().patch(`/roles/${role.id}`), owner).send(body);
        expect({ body, status: res.status }).toEqual({ body, status: 400 });
      }

      expect(await rows()).toEqual(before);
      expect(await storedRole(role.id)).toEqual({ name: 'Renamed later', description: '' });
      expect(await storedPermissions(role.id)).toEqual(['users.view']);
    });

    it('needs roles.edit', async () => {
      const { body: role } = await createRole(owner, { name: 'Viewer target', permissions: [] }).expect(201);
      await as(http().patch(`/roles/${role.id}`), viewer).send({ name: 'Nope' }).expect(403);
      expect(await storedRole(role.id)).toEqual({ name: 'Viewer target', description: '' });
    });

    it('keeps one of two concurrent permission sets, never a mix', async () => {
      const { body: role } = await createRole(owner, { name: 'Raced', permissions: [] }).expect(201);
      const first = ['users.view', 'users.edit'];
      const second = ['roles.view', 'roles.edit', 'company.edit'];

      await Promise.all([
        as(http().patch(`/roles/${role.id}`), owner).send({ permissions: first }).expect(200),
        as(http().patch(`/roles/${role.id}`), owner).send({ permissions: second }).expect(200),
      ]);

      expect([first.sort(), second.sort()]).toContainEqual(await storedPermissions(role.id));
    });
  });

  describe('S2: DELETE /roles/:id', () => {
    it("deletes the role and takes it from its members", async () => {
      const { body: role } = await createRole(owner, {
        name: 'Temporary',
        permissions: ['users.view'],
      }).expect(201);
      const holder = await member('temp_holder', role.id);
      const me = () => as(http().get('/auth/me'), holder).expect(200);
      expect((await me()).body.permissions).toEqual(['users.view']);
      expect((await as(http().get(`/roles/${role.id}`), owner).expect(200)).body.memberCount).toBe(1);
      const before = await rows();

      await as(http().delete(`/roles/${role.id}`), owner).expect(204);

      expect(await rows()).toEqual({
        ...before,
        roles: before.roles - 1,
        rolePermissions: before.rolePermissions - 1,
        membershipRoles: before.membershipRoles - 1,
      });
      expect((await me()).body).toMatchObject({ roles: [], permissions: [] });
      expect((await as(http().get(`/roles/${role.id}`), owner).expect(404)).body).toEqual(
        ROLE_NOT_FOUND,
      );
      const held = await db
        .select()
        .from(membershipRoles)
        .where(eq(membershipRoles.roleId, role.id));
      expect(held).toEqual([]);
    });

    it('needs roles.delete', async () => {
      const { body: role } = await createRole(owner, { name: 'Undeletable', permissions: [] }).expect(201);
      await as(http().delete(`/roles/${role.id}`), viewer).expect(403);
      expect(await storedRole(role.id)).not.toBeNull();
    });
  });

  describe('S2: unknown roles and the Admin role', () => {
    it('answers 404 with the same body for an unknown id on every route', async () => {
      const before = await rows();

      for (const req of [
        as(http().get(`/roles/${UNKNOWN_ROLE}`), owner),
        as(http().patch(`/roles/${UNKNOWN_ROLE}`), owner).send({ name: 'Ghost' }),
        as(http().delete(`/roles/${UNKNOWN_ROLE}`), owner),
      ]) {
        expect((await req.expect(404)).body).toEqual(ROLE_NOT_FOUND);
      }
      for (const req of [
        as(http().patch('/roles/nope'), owner).send({ name: 'Ghost' }),
        as(http().delete('/roles/nope'), owner),
      ]) {
        await req.expect(400);
      }

      expect(await rows()).toEqual(before);
    });

    it('never changes or deletes the Admin role, not even for the platform admin', async () => {
      const root = await platformAdmin();
      const before = await rows();

      for (const user of [owner, root]) {
        for (const body of [{ name: 'Boss' }, { description: 'x' }, { permissions: [] }, {}]) {
          const res = await as(http().patch(`/roles/${adminRoleId}`), user).send(body).expect(403);
          expect(res.body).toEqual(READONLY);
        }
        expect((await as(http().delete(`/roles/${adminRoleId}`), user).expect(403)).body).toEqual(
          READONLY,
        );
      }

      expect(await rows()).toEqual(before);
      expect((await as(http().get(`/roles/${adminRoleId}`), owner).expect(200)).body).toMatchObject({
        name: 'Admin',
        isSystem: true,
        permissions: ALL_COMPANY_PERMISSIONS,
        memberCount: 1,
      });
    });
  });

  describe('S3: escalation', () => {
    // The manager holds roles.* and users.view, not users.edit/create/delete
    // nor company.edit.
    let guarded: { id: string };

    beforeAll(async () => {
      guarded = (
        await createRole(owner, {
          name: 'Guarded',
          permissions: ['users.view', 'users.delete'],
        }).expect(201)
      ).body;
    });

    it('lets a member create and edit roles within its own permissions', async () => {
      const { body } = await createRole(manager, {
        name: 'Junior managers',
        permissions: ['roles.view', 'users.view'],
      }).expect(201);
      await as(http().patch(`/roles/${body.id}`), manager)
        .send({ name: 'Junior', permissions: ['roles.view'] })
        .expect(200);
      await as(http().delete(`/roles/${body.id}`), manager).expect(204);
    });

    it('refuses creating a role with a permission the caller lacks', async () => {
      const before = await rows();

      for (const permissions of [['users.delete'], ['users.view', 'company.edit']]) {
        const res = await createRole(manager, { name: 'Escalated', permissions }).expect(403);
        expect(res.body).toEqual(ESCALATION);
      }

      expect(await rows()).toEqual(before);
    });

    it('refuses adding a permission the caller lacks', async () => {
      const { body: role } = await createRole(manager, {
        name: 'Will escalate',
        permissions: ['users.view'],
      }).expect(201);
      const before = await rows();

      const res = await as(http().patch(`/roles/${role.id}`), manager)
        .send({ name: 'Escalated', permissions: ['users.view', 'users.edit'] })
        .expect(403);

      expect(res.body).toEqual(ESCALATION);
      expect(await rows()).toEqual(before);
      expect(await storedRole(role.id)).toEqual({ name: 'Will escalate', description: '' });
      expect(await storedPermissions(role.id)).toEqual(['users.view']);
    });

    it('refuses touching a role that holds a permission the caller lacks', async () => {
      const before = await rows();

      for (const body of [
        { name: 'Renamed' },
        { description: 'Changed' },
        // Removing what the caller cannot grant is refused too.
        { permissions: ['users.view'] },
        { permissions: [] },
        {},
      ]) {
        const res = await as(http().patch(`/roles/${guarded.id}`), manager).send(body).expect(403);
        expect(res.body).toEqual(ESCALATION);
      }
      expect((await as(http().delete(`/roles/${guarded.id}`), manager).expect(403)).body).toEqual(
        ESCALATION,
      );

      expect(await rows()).toEqual(before);
      expect(await storedRole(guarded.id)).toEqual({ name: 'Guarded', description: '' });
      expect(await storedPermissions(guarded.id)).toEqual(['users.delete', 'users.view']);
    });

    it('never restricts an Admin holder or the platform admin, even outside the company', async () => {
      const root = await platformAdmin();

      for (const user of [owner, root]) {
        const { body } = await createRole(user, {
          name: `Everything ${user.username}`,
          permissions: ALL_COMPANY_PERMISSIONS,
        }).expect(201);
        await as(http().patch(`/roles/${body.id}`), user)
          .send({ permissions: ['users.delete'] })
          .expect(200);
        await as(http().delete(`/roles/${body.id}`), user).expect(204);
      }
      await as(http().patch(`/roles/${guarded.id}`), root)
        .send({ description: 'Touched by the platform admin' })
        .expect(200);
    });
  });

  // Regression tests from the independent verification of T1.
  describe('verifier regressions', () => {
    const ADMIN_NAMES = ['admin', 'ADMIN', '  Admin  ', 'aDmIn'];

    it('S2: refuses the Admin name in any case or padding, on create and on rename', async () => {
      const { body: other } = await createRole(owner, {
        name: 'Not the admin',
        permissions: [],
      }).expect(201);
      const before = await rows();

      for (const name of ADMIN_NAMES) {
        const created = await createRole(owner, { name, permissions: [] }).expect(409);
        expect(created.body).toEqual(NAME_TAKEN);
        const renamed = await as(http().patch(`/roles/${other.id}`), owner)
          .send({ name })
          .expect(409);
        expect(renamed.body).toEqual(NAME_TAKEN);
      }

      expect(await rows()).toEqual(before);
      expect(await storedRole(other.id)).toEqual({ name: 'Not the admin', description: '' });
    });

    it('S2/S3: refuses platform, unknown and malformed permissions on create', async () => {
      const before = await rows();

      for (const permissions of [
        ['companies.view'],
        ['companies.create'],
        ['ROLES.VIEW'],
        [' roles.view'],
        [null],
        [{ a: 1 }],
        'roles.view',
        null,
      ]) {
        const res = await createRole(owner, { name: 'Malformed', permissions });
        expect({ permissions, status: res.status }).toEqual({ permissions, status: 400 });
      }

      expect(await rows()).toEqual(before);
    });

    it('S2: keeps the Admin role read-only even for an empty PATCH', async () => {
      const root = await platformAdmin();
      const before = await rows();

      for (const user of [owner, root, manager]) {
        const res = await as(http().patch(`/roles/${adminRoleId}`), user).send({}).expect(403);
        expect(res.body).toEqual(READONLY);
      }

      expect(await rows()).toEqual(before);
    });

    it('S2: rejects isSystem and companyId in the body, storing nothing', async () => {
      const stranger = await signUp('body_stranger');
      const theirs = await http()
        .get('/companies/mine')
        .set('Authorization', `Bearer ${stranger.token}`)
        .expect(200);
      const otherCompanyId = theirs.body[0].id as string;
      const stored = async (roleId: string) =>
        (
          await db
            .select({
              companyId: roles.companyId,
              isSystem: roles.isSystem,
              name: roles.name,
            })
            .from(roles)
            .where(eq(roles.id, roleId))
        )[0];
      const named = (name: string) =>
        db.select({ id: roles.id }).from(roles).where(eq(roles.name, name));

      const rejected = await createRole(owner, {
        name: 'Smuggled',
        permissions: [],
        isSystem: true,
        companyId: otherCompanyId,
      }).expect(400);
      expect(rejected.body.message).toEqual(
        expect.arrayContaining([
          'property isSystem should not exist',
          'property companyId should not exist',
        ]),
      );
      expect(await named('Smuggled')).toEqual([]);

      const { body } = await createRole(owner, {
        name: 'Plain',
        permissions: [],
      }).expect(201);
      await as(http().patch(`/roles/${body.id}`), owner)
        .send({ name: 'Smuggled again', isSystem: true, companyId: otherCompanyId })
        .expect(400);
      expect(await stored(body.id)).toEqual({
        companyId,
        isSystem: false,
        name: 'Plain',
      });
      await as(http().delete(`/roles/${body.id}`), owner).expect(204);
    });

    it('S1: answers 404 to every write method on /permissions, changing nothing', async () => {
      const root = await platformAdmin();
      const before = await rows();

      for (const user of [owner, root]) {
        for (const method of ['post', 'put', 'patch', 'delete'] as const) {
          await as(http()[method]('/permissions'), user)
            .send({ key: 'users.view', label: 'View users' })
            .expect(404);
        }
      }

      expect(await rows()).toEqual(before);
    });
  });
});
