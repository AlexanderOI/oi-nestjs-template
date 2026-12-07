import { Controller, Get, type INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { RequirePermission } from '#/authorization/require-permission.decorator';
import { rolePermissions, roles, userRoles, users } from '#/database/schema';
import { RoleRepository } from '#/role/role.repository';
import { createTestApp } from './support/test-app.js';

// Routes only this test mounts, to check the guard on each kind of route.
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

  // Declares no permission: denied by default.
  @Get('undeclared')
  undeclared() {
    return 'ok';
  }
}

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

  const get = (path: string, token?: string) => {
    const req = request(app.getHttpServer()).get(path);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  // A fresh user per test, signed in.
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

  const createRole = async (name: string, permissions: string[]) => {
    const [role] = await db
      .insert(roles)
      .values({ name })
      .returning({ id: roles.id });
    if (permissions.length > 0) {
      await db
        .insert(rolePermissions)
        .values(
          permissions.map((permission) => ({ roleId: role.id, permission })),
        );
    }
    return role.id;
  };

  const assign = (userId: string, roleId: string) =>
    db.insert(userRoles).values({ userId, roleId });

  it('answers 401 to a guest and 403 to a user without roles', async () => {
    const { token } = await newUser();

    await get('/probe/view').expect(401);
    await get('/probe/view', token).expect(403);
  });

  it('lets a user in when one of their roles has the permission', async () => {
    const { id, token } = await newUser();
    await assign(id, await createRole('viewer', ['users.view']));

    await get('/probe/view', token).expect(200);
    await get('/probe/view-and-edit', token).expect(403);
  });

  it('adds up the permissions of every role of the user', async () => {
    const { id, token } = await newUser();
    await assign(id, await createRole('reader', ['users.view']));
    await assign(id, await createRole('editor', ['users.edit']));

    await get('/probe/view-and-edit', token).expect(200);
  });

  it('applies a change to a role at once, without signing in again', async () => {
    const { id, token } = await newUser();
    const roleId = await createRole('changing', []);
    await assign(id, roleId);
    await get('/probe/view', token).expect(403);

    await db
      .insert(rolePermissions)
      .values({ roleId, permission: 'users.view' });
    await get('/probe/view', token).expect(200);

    await db.delete(userRoles).where(eq(userRoles.userId, id));
    await get('/probe/view', token).expect(403);
  });

  it('gives the admin role every permission', async () => {
    const { id, token } = await newUser();
    const [admin] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.name, 'admin'));
    await assign(id, admin.id);

    await get('/probe/view-and-edit', token).expect(200);
  });

  it('ignores stored permissions that are not in the catalog', async () => {
    const { id, token } = await newUser();
    await assign(id, await createRole('legacy', ['users.fly']));

    const { body } = await get('/auth/me', token).expect(200);
    expect(body.permissions).toEqual([]);
  });

  it('denies a route that declares no permission', async () => {
    const { id, token } = await newUser();
    const [admin] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.name, 'admin'));
    await assign(id, admin.id);

    await get('/probe/undeclared', token).expect(403);
  });

  it('returns the roles and permissions in /auth/me', async () => {
    const { id, token } = await newUser();
    const roleId = await createRole('support', ['users.view', 'users.edit']);
    await assign(id, roleId);

    const { body } = await get('/auth/me', token).expect(200);

    expect(body.roles).toEqual([{ id: roleId, name: 'support' }]);
    expect(body.permissions.sort()).toEqual(['users.edit', 'users.view']);
  });

  it('lists a permission shared by two roles once', async () => {
    const { id, token } = await newUser();
    await assign(id, await createRole('one', ['users.view', 'users.edit']));
    await assign(id, await createRole('two', ['users.view']));

    const { body } = await get('/auth/me', token).expect(200);

    expect(body.roles).toHaveLength(2);
    expect(body.permissions.sort()).toEqual(['users.edit', 'users.view']);
  });

  it('loads the user and their access with one query each', async () => {
    const { id, token } = await newUser();
    await assign(id, await createRole('counted', ['users.view']));
    const select = vi.spyOn(db, 'select');
    const selectDistinct = vi.spyOn(db, 'selectDistinct');

    await get('/auth/me', token).expect(200);

    expect(select.mock.calls.length + selectDistinct.mock.calls.length).toBe(2);
    vi.restoreAllMocks();
  });

  it('answers 401 to a stale token without loading its roles', async () => {
    const { token } = await newUser();
    await request(app.getHttpServer())
      .post('/auth/sign-out-all')
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
    const accessOf = vi.spyOn(app.get(RoleRepository), 'accessOf');

    await get('/auth/me', token).expect(401);

    expect(accessOf).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('returns no roles for a user without any (the front shows the profile)', async () => {
    const { token } = await newUser();

    const { body } = await get('/auth/me', token).expect(200);

    expect(body).toMatchObject({ roles: [], permissions: [] });
  });
});
