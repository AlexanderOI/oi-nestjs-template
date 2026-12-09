import { Controller, Get, type INestApplication } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import {
  ALL_COMPANY_PERMISSIONS,
  ALL_PLATFORM_PERMISSIONS,
} from '#/modules/authorization/permissions';
import {
  companies,
  memberships,
  membershipRoles,
  rolePermissions,
  roles,
  users,
} from '#/schema';
import { RoleRepository } from '#/modules/role/role.repository';
import { createTestApp } from './support/test-app.js';

@Controller('probe')
class ProbeController {
  @RequirePermission('users.view')
  @Get('view')
  view() {
    return 'ok';
  }

  @RequirePermission('users.view', 'users.edit')
  @Get('view-and-edit')
  viewAndEdit() {
    return 'ok';
  }

  // A platform permission: needs no X-Company-Id.
  @RequirePermission('companies.view')
  @Get('companies')
  companies() {
    return 'ok';
  }

  // A platform and a company permission together: both are required.
  @RequirePermission('companies.view', 'users.view')
  @Get('mixed')
  mixed() {
    return 'ok';
  }

  // Public: providers never run, so X-Company-Id is not looked at.
  @Public()
  @Get('pub')
  pub() {
    return 'ok';
  }

  // Declares no permission: denied by default.
  @Get('undeclared')
  undeclared() {
    return 'ok';
  }
}

const UNKNOWN_COMPANY = '00000000-0000-4000-8000-000000000000';

describe('Authorization (e2e)', () => {
  let app: INestApplication<App>;
  let db: Awaited<ReturnType<typeof createTestApp>>['db'];
  let close: () => Promise<void>;
  let seq = 0;

  beforeAll(async () => {
    ({ app, db, close } = await createTestApp({
      controllers: [ProbeController],
    }));
  });

  afterAll(() => close());

  const get = (path: string, token?: string, companyId?: string) => {
    let req = request(app.getHttpServer()).get(path);
    if (token) req = req.set('Authorization', `Bearer ${token}`);
    if (companyId !== undefined) req = req.set('X-Company-Id', companyId);
    return req;
  };

  const newUser = async () => {
    const username = `user_${++seq}`;
    const email = `${username}@example.com`;
    await request(app.getHttpServer())
      .post('/auth/sign-up')
      .send({ email, username, name: username, password: 'secret-123' })
      .expect(201);
    const { body } = await request(app.getHttpServer())
      .post('/auth/sign-in')
      .send({ email, password: 'secret-123' })
      .expect(200);
    const [{ id }] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email));
    return { id, token: body.accessToken as string };
  };

  const makePlatformAdmin = (userId: string) =>
    db
      .update(users)
      .set({ isPlatformAdmin: true })
      .where(eq(users.id, userId));

  // Companies, memberships and roles are written straight to the database,
  // to set up exact states without going through their endpoints.
  const newCompany = async (active = true) => {
    const slug = `company-${++seq}`;
    const [company] = await db
      .insert(companies)
      .values({ name: slug, slug, active })
      .returning({ id: companies.id });
    return company.id;
  };

  const newRole = async (
    companyId: string,
    permissions: string[],
    options: { name?: string; isSystem?: boolean } = {},
  ) => {
    const [role] = await db
      .insert(roles)
      .values({
        companyId,
        name: options.name ?? `role_${++seq}`,
        isSystem: options.isSystem ?? false,
      })
      .returning({ id: roles.id, name: roles.name });
    if (permissions.length > 0) {
      await db
        .insert(rolePermissions)
        .values(
          permissions.map((permission) => ({ roleId: role.id, permission })),
        );
    }
    return role;
  };

  const join = async (
    companyId: string,
    userId: string,
    roleIds: string[],
    status: 'active' | 'invited' | 'disabled' = 'active',
  ) => {
    await db.insert(memberships).values({ companyId, userId, status });
    if (roleIds.length > 0) {
      await db
        .insert(membershipRoles)
        .values(roleIds.map((roleId) => ({ companyId, userId, roleId })));
    }
  };

  const NOT_A_MEMBER = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You are not a member of this company',
    code: 'not_a_member',
  };

  it('answers 401 to a guest and 403 to a member without roles', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    await join(companyId, id, []);

    await get('/probe/view', undefined, companyId).expect(401);
    await get('/probe/view', token, companyId).expect(403);
  });

  it('lets a member in when one of their roles in the company has the permission', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, ['users.view']);
    await join(companyId, id, [role.id]);

    await get('/probe/view', token, companyId).expect(200);
    await get('/probe/view-and-edit', token, companyId).expect(403);
  });

  it('gives roles in company A permissions only with X-Company-Id A, not with B', async () => {
    const { id, token } = await newUser();
    const a = await newCompany();
    const b = await newCompany();
    const role = await newRole(a, ['users.view']);
    await join(a, id, [role.id]);
    await join(b, id, []);

    await get('/probe/view', token, a).expect(200);
    await get('/probe/view', token, b).expect(403);
  });

  it('gives the same user different permissions per company', async () => {
    const { id, token } = await newUser();
    const a = await newCompany();
    const b = await newCompany();
    const viewer = await newRole(a, ['users.view'], { name: 'viewer' });
    const editor = await newRole(b, ['users.view', 'users.edit'], {
      name: 'editor',
    });
    await join(a, id, [viewer.id]);
    await join(b, id, [editor.id]);

    await get('/probe/view-and-edit', token, a).expect(403);
    await get('/probe/view-and-edit', token, b).expect(200);
    const inA = await get('/auth/me', token, a).expect(200);
    const inB = await get('/auth/me', token, b).expect(200);
    expect(inA.body).toMatchObject({
      companyId: a,
      roles: [viewer],
      permissions: ['users.view'],
    });
    expect(inB.body).toMatchObject({
      companyId: b,
      roles: [editor],
      permissions: ['users.view', 'users.edit'],
    });
  });

  it('adds up the permissions of every role of the member', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const viewer = await newRole(companyId, ['users.view']);
    const editor = await newRole(companyId, ['users.edit']);
    await join(companyId, id, [viewer.id, editor.id]);

    await get('/probe/view-and-edit', token, companyId).expect(200);
  });

  it('applies a change to a role at once, without signing in again', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, []);
    await join(companyId, id, [role.id]);
    await get('/probe/view', token, companyId).expect(403);

    await db
      .insert(rolePermissions)
      .values({ roleId: role.id, permission: 'users.view' });

    await get('/probe/view', token, companyId).expect(200);
  });

  // A company role never grants a platform permission, even if stored.
  it('ignores stored permissions that are not company permissions in the catalog', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, [
      'users.view',
      'users.fly',
      'companies.view',
    ]);
    await join(companyId, id, [role.id]);

    const { body } = await get('/auth/me', token, companyId).expect(200);
    expect(body.permissions).toEqual(['users.view']);
    expect(body.platformPermissions).toEqual([]);
    await get('/probe/companies', token, companyId).expect(403);
  });

  it('returns the company, roles and permissions in /auth/me', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, ['roles.view', 'users.view'], {
      name: 'support',
    });
    await join(companyId, id, [role.id]);

    const { body } = await get('/auth/me', token, companyId).expect(200);

    expect(body).toMatchObject({
      id,
      companyId,
      isPlatformAdmin: false,
      roles: [{ id: role.id, name: 'support' }],
      permissions: ['users.view', 'roles.view'],
      platformPermissions: [],
    });
  });

  it('lists a permission shared by two roles once', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const a = await newRole(companyId, ['users.view', 'users.edit']);
    const b = await newRole(companyId, ['users.view']);
    await join(companyId, id, [a.id, b.id]);

    const { body } = await get('/auth/me', token, companyId).expect(200);

    expect(body.permissions).toEqual(['users.view', 'users.edit']);
    expect(body.roles).toHaveLength(2);
  });

  it("gives the company's system Admin role every company permission", async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const admin = await newRole(companyId, [], {
      name: 'Admin',
      isSystem: true,
    });
    await join(companyId, id, [admin.id]);

    const { body } = await get('/auth/me', token, companyId).expect(200);

    expect(body.permissions).toEqual(ALL_COMPANY_PERMISSIONS);
    expect(body.platformPermissions).toEqual([]);
  });

  it('answers 403 when the membership is deactivated, without touching other companies', async () => {
    const { id, token } = await newUser();
    const a = await newCompany();
    const b = await newCompany();
    const roleA = await newRole(a, ['users.view']);
    const roleB = await newRole(b, ['users.view']);
    await join(a, id, [roleA.id], 'disabled');
    await join(b, id, [roleB.id]);

    const { body } = await get('/probe/view', token, a).expect(403);
    expect(body).toEqual(NOT_A_MEMBER);
    await get('/probe/view', token, b).expect(200);
  });

  it('answers 403 to an invited, not yet active, member', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, ['users.view']);
    await join(companyId, id, [role.id], 'invited');

    const { body } = await get('/probe/view', token, companyId).expect(403);
    expect(body).toEqual(NOT_A_MEMBER);
  });

  it('answers 403 company_inactive to a member of a deactivated company', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany(false);
    const role = await newRole(companyId, ['users.view']);
    await join(companyId, id, [role.id]);

    const { body } = await get('/auth/me', token, companyId).expect(403);
    expect(body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'This company is deactivated',
      code: 'company_inactive',
    });
  });

  // Whether a company exists is not revealed to whoever isn't in it.
  it('answers a non-member, an unknown company and an inactive one alike', async () => {
    const { token } = await newUser();
    const other = await newCompany();
    const inactive = await newCompany(false);

    const nonMember = await get('/auth/me', token, other).expect(403);
    const unknown = await get('/auth/me', token, UNKNOWN_COMPANY).expect(403);
    const closed = await get('/auth/me', token, inactive).expect(403);

    expect(nonMember.body).toEqual(NOT_A_MEMBER);
    expect(unknown.body).toEqual(NOT_A_MEMBER);
    expect(closed.body).toEqual(NOT_A_MEMBER);
  });

  it('answers 400 invalid_company_id to a malformed X-Company-Id', async () => {
    const { token } = await newUser();

    for (const value of ['not-a-uuid', '', '1234']) {
      const { body } = await get('/auth/me', token, value).expect(400);
      expect(body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'X-Company-Id must be a UUID',
        code: 'invalid_company_id',
      });
    }
  });

  // A1: the header is compared with path params later (companies T3), so
  // AuthUser.companyId is always the lowercase form.
  it('accepts an uppercase X-Company-Id and returns companyId in lowercase', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, ['users.view']);
    await join(companyId, id, [role.id]);

    const lower = await get('/auth/me', token, companyId).expect(200);
    const upper = await get('/auth/me', token, companyId.toUpperCase()).expect(
      200,
    );

    expect(upper.body.companyId).toBe(companyId.toLowerCase());
    expect(upper.body.permissions).toEqual(['users.view']);
    expect(upper.body.roles).toEqual(lower.body.roles);
    await get('/probe/view', token, companyId.toUpperCase()).expect(200);
  });

  it('answers 400 invalid_company_id to a repeated X-Company-Id', async () => {
    const { id, token } = await newUser();
    const a = await newCompany();
    const b = await newCompany();
    await join(a, id, []);
    await join(b, id, []);

    const { body } = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      // An array sends one header line per value (Node's setHeader).
      .set('X-Company-Id', [a, b] as unknown as string)
      .expect(400);

    expect(body.code).toBe('invalid_company_id');
  });

  it('ignores X-Company-Id on public routes, even with a token', async () => {
    const { token } = await newUser();

    for (const value of ['garbage', UNKNOWN_COMPANY]) {
      await get('/health', token, value).expect(200);
      await get('/probe/pub', token, value).expect(200);
    }
  });

  it('answers byte-identical 403 bodies to an unknown company, a non-member and an inactive company non-member', async () => {
    const { token } = await newUser();
    const other = await newCompany();
    const inactive = await newCompany(false);

    const texts = await Promise.all(
      [UNKNOWN_COMPANY, other, inactive].map(
        async (companyId) =>
          (await get('/auth/me', token, companyId).expect(403)).text,
      ),
    );

    expect(new Set(texts).size).toBe(1);
    expect(JSON.parse(texts[0])).toEqual(NOT_A_MEMBER);
  });

  // membership_roles' composite keys tie a role to the membership's company.
  it('refuses, in the database, a role of company A in a membership of company B', async () => {
    const { id } = await newUser();
    const a = await newCompany();
    const b = await newCompany();
    const roleOfA = await newRole(a, ['users.view']);
    await join(b, id, []);

    await expect(
      db
        .insert(membershipRoles)
        .values({ companyId: b, userId: id, roleId: roleOfA.id }),
    ).rejects.toThrow();
  });

  it('never gives a company system Admin a stored platform permission', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const admin = await newRole(companyId, ['companies.view'], {
      name: 'Admin',
      isSystem: true,
    });
    await join(companyId, id, [admin.id]);

    await get('/probe/companies', token, companyId).expect(403);
    await get('/probe/companies', token).expect(403);
    const { body } = await get('/auth/me', token, companyId).expect(200);
    expect(body.permissions).toEqual(ALL_COMPANY_PERMISSIONS);
    expect(body.platformPermissions).toEqual([]);
    expect(body.isPlatformAdmin).toBe(false);
  });

  it('answers 400 company_required to a company permission without X-Company-Id', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, ['users.view']);
    await join(companyId, id, [role.id]);

    const { body } = await get('/probe/view', token).expect(400);

    expect(body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'This route needs the X-Company-Id header',
      code: 'company_required',
    });
  });

  // T2 review R3-001: a route declaring a platform and a company permission.
  it('requires both permissions on a route mixing a platform and a company permission', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, ['users.view']);
    await join(companyId, id, [role.id]);

    // The company permission alone is not enough.
    await get('/probe/mixed', token, companyId).expect(403);
    // Without the header the missing header wins, even for a caller without
    // the platform permission: 400 company_required, not 403.
    const noHeader = await get('/probe/mixed', token).expect(400);
    expect(noHeader.body.code).toBe('company_required');

    const admin = await newUser();
    await makePlatformAdmin(admin.id);
    // The platform permission alone needs no header, but the company one does.
    const missing = await get('/probe/mixed', admin.token).expect(400);
    expect(missing.body.code).toBe('company_required');
    await get('/probe/mixed', admin.token, companyId).expect(200);
    await get('/probe/mixed', undefined, companyId).expect(401);
  });

  it('checks a platform permission without X-Company-Id', async () => {
    const { id, token } = await newUser();

    await get('/probe/companies', token).expect(403);
    await makePlatformAdmin(id);
    await get('/probe/companies', token).expect(200);
  });

  // The platform admin is above companies (companies S2/S4): platform
  // permissions everywhere, and every company permission in any active
  // company, member or not.
  it('gives the platform admin platform permissions and every company permission in any active company', async () => {
    const { id, token } = await newUser();
    await makePlatformAdmin(id);
    const companyId = await newCompany();

    await get('/probe/view-and-edit', token, companyId).expect(200);
    const inCompany = await get('/auth/me', token, companyId).expect(200);
    expect(inCompany.body).toMatchObject({
      companyId,
      isPlatformAdmin: true,
      roles: [],
      permissions: ALL_COMPANY_PERMISSIONS,
      platformPermissions: ALL_PLATFORM_PERMISSIONS,
    });

    const outside = await get('/auth/me', token).expect(200);
    expect(outside.body).toMatchObject({
      companyId: null,
      isPlatformAdmin: true,
      roles: [],
      permissions: [],
      platformPermissions: ALL_PLATFORM_PERMISSIONS,
    });
    await get('/probe/companies', token).expect(200);
    await get('/probe/view', token).expect(400);
  });

  it('answers the platform admin 403 for an unknown or inactive company', async () => {
    const { id, token } = await newUser();
    await makePlatformAdmin(id);
    const inactive = await newCompany(false);

    const unknown = await get('/auth/me', token, UNKNOWN_COMPANY).expect(403);
    expect(unknown.body).toEqual(NOT_A_MEMBER);
    const closed = await get('/auth/me', token, inactive).expect(403);
    expect(closed.body.code).toBe('company_inactive');
  });

  it('denies a route that declares no permission, even to the platform admin', async () => {
    const { id, token } = await newUser();
    await makePlatformAdmin(id);
    const companyId = await newCompany();

    await get('/probe/undeclared', token).expect(403);
    await get('/probe/undeclared', token, companyId).expect(403);
  });

  // The platform flag comes with the token owner, so the request path is the
  // user query, plus one join for the company when X-Company-Id is sent.
  it('loads the user with one query, and the company access with one more', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    const role = await newRole(companyId, ['users.view', 'users.edit']);
    await join(companyId, id, [role.id]);
    const select = vi.spyOn(db, 'select');
    const selectDistinct = vi.spyOn(db, 'selectDistinct');
    const count = () =>
      select.mock.calls.length + selectDistinct.mock.calls.length;

    await get('/auth/me', token).expect(200);
    expect(count()).toBe(1);

    select.mockClear();
    selectDistinct.mockClear();
    await get('/probe/view-and-edit', token, companyId).expect(200);
    expect(count()).toBe(2);
    vi.restoreAllMocks();
  });

  it('answers 401 to a stale token without loading its company access', async () => {
    const { id, token } = await newUser();
    const companyId = await newCompany();
    await join(companyId, id, []);
    await request(app.getHttpServer())
      .post('/auth/sign-out-all')
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    const companyAccess = vi.spyOn(app.get(RoleRepository), 'companyAccess');

    await get('/auth/me', token, companyId).expect(401);
    // Credentials are checked first: a stale token with a bad header is a 401.
    await get('/auth/me', token, 'not-a-uuid').expect(401);

    expect(companyAccess).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('returns no company, roles or permissions without X-Company-Id (the front shows the profile)', async () => {
    const { token } = await newUser();

    const { body } = await get('/auth/me', token).expect(200);

    expect(body).toMatchObject({
      companyId: null,
      isPlatformAdmin: false,
      roles: [],
      permissions: [],
      platformPermissions: [],
    });
  });
});
