import { Controller, Get, type INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { ALL_PERMISSIONS } from '#/modules/authorization/permissions';
import { users } from '#/schema';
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

  it('answers 401 to a guest and 403 to a user without roles', async () => {
    const { token } = await newUser();

    await get('/probe/view').expect(401);
    await get('/probe/view', token).expect(403);
  });

  // The global admin role became the platform admin flag (companies S2).
  it('gives the platform admin every permission', async () => {
    const { id, token } = await newUser();
    await makePlatformAdmin(id);

    await get('/probe/view-and-edit', token).expect(200);
    const { body } = await get('/auth/me', token).expect(200);
    expect(body).toMatchObject({ roles: [], permissions: ALL_PERMISSIONS });
  });

  it('denies the platform admin a route that declares no permission', async () => {
    const { id, token } = await newUser();
    await makePlatformAdmin(id);

    await get('/probe/undeclared', token).expect(403);
  });

  // Roles belong to a company now (companies S1); they are loaded for the
  // company of the request in companies T2 (S3/S4), which brings back these
  // cases scoped by X-Company-Id.
  it.todo(
    'lets a member in when one of their roles in the company has the permission',
  );
  it.todo('adds up the permissions of every role of the member');
  it.todo('applies a change to a role at once, without signing in again');
  it.todo('ignores stored permissions that are not in the catalog');
  it.todo('returns the roles and permissions in /auth/me');
  it.todo('lists a permission shared by two roles once');

  it('loads the user and their access with one query each', async () => {
    const { id, token } = await newUser();
    await makePlatformAdmin(id);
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
