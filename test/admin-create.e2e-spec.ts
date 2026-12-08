import { Controller, Get, type INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ALL_PLATFORM_PERMISSIONS } from '#/modules/authorization/permissions';
import { RequirePermission } from '#/modules/authorization/require-permission.decorator';
import { runAdminCreate } from '../scripts/admin-create.js';
import { createTestApp } from './support/test-app.js';

@Controller('admin-probe')
class AdminProbeController {
  // Platform permissions: no X-Company-Id needed.
  @RequirePermission('companies.view', 'companies.deactivate')
  @Get()
  probe() {
    return 'ok';
  }
}

// The admin:create script against the app's own database: the password it
// prints is the one the admin signs in with.
describe('admin:create (e2e)', () => {
  let app: INestApplication<App>;
  let db: Awaited<ReturnType<typeof createTestApp>>['db'];
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, db, close } = await createTestApp({
      controllers: [AdminProbeController],
    }));
  });

  afterAll(() => close());

  it('creates a platform admin who signs in with the printed password and passes permission checks', async () => {
    const out: string[] = [];
    const code = await runAdminCreate(
      { ADMIN_EMAIL: 'root@example.com' },
      () => ({ db, close: async () => {} }),
      new PasswordHasher({ logN: 10 }),
      { log: (message) => out.push(message), error: () => {} },
    );
    expect(code).toBe(0);
    const password = /^Password \(shown only once\): (\S+)$/m.exec(
      out.join('\n'),
    )![1];

    const { body } = await request(app.getHttpServer())
      .post('/auth/sign-in')
      .send({ email: 'root@example.com', password })
      .expect(200);
    const token = body.accessToken as string;

    await request(app.getHttpServer())
      .get('/admin-probe')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const me = await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(me.body).toMatchObject({
      email: 'root@example.com',
      username: 'root',
      verified: true,
      // A platform admin (companies S2), not a role.
      isPlatformAdmin: true,
      companyId: null,
      roles: [],
      permissions: [],
      platformPermissions: ALL_PLATFORM_PERMISSIONS,
    });
  });
});
