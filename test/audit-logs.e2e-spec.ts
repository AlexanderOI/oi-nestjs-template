import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { AuditAction } from '#/modules/audit/audit-actions';
import { AuditService } from '#/modules/audit/audit.service';
import { InvitationService } from '#/modules/invitation/invitation.service';
import { auditLogs } from '#/schema';
import { auditSettled } from './support/audit.js';
import {
  e2eHelpers,
  PASSWORD,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

interface Item {
  id: string;
  action: string;
  description: string;
  user: { id: string; name: string } | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

describe('Audit log (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let close: () => Promise<void>;
  const { http, signUp } = e2eHelpers(() => ({ app, db }));

  let owner: SignedUpUser;
  let leaver: SignedUpUser;
  let viewer: SignedUpUser;
  let outsider: SignedUpUser;
  let companyId: string;
  // Newest first; the last two share their instant.
  let seeded: (typeof auditLogs.$inferSelect)[];

  const auth = (req: request.Test, user: SignedUpUser, company = companyId) =>
    req
      .set('Authorization', `Bearer ${user.token}`)
      .set('X-Company-Id', company);

  const list = async (query: Record<string, string> = {}) =>
    (await auth(http().get('/audit-logs').query(query), owner).expect(200))
      .body as { items: Item[]; nextCursor: string | null; total: number };

  const ids = async (query: Record<string, string> = {}) =>
    (await list(query)).items.map((item) => item.id);

  const at = (day: number) => new Date(Date.UTC(2025, 0, day, 12, 30, 15));

  const join = async (user: SignedUpUser, permissions: string[]) => {
    const role = await auth(http().post('/roles'), owner)
      .send({ name: `role_${user.username}`, permissions })
      .expect(201);
    await app
      .get(InvitationService)
      .invite(companyId, user.email, owner.id, [role.body.id]);
    const token = mailbox
      .filter({ to: user.email })
      .at(-1)!
      .link('/accept-invitation')
      .searchParams.get('token');
    await http()
      .post('/invitations/accept')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ token })
      .expect(200);
  };

  beforeAll(async () => {
    ({ app, db, mailbox, close } = await createTestApp());
    owner = await signUp('audit_owner');
    const mine = await http()
      .get('/companies/mine')
      .set('Authorization', `Bearer ${owner.token}`)
      .expect(200);
    companyId = mine.body[0].id;

    leaver = await signUp('audit_leaver');
    await join(leaver, ['users.view']);
    viewer = await signUp('audit_viewer');
    await join(viewer, ['audit.view']);
    outsider = await signUp('audit_outsider');
    await join(outsider, ['users.view', 'roles.view', 'company.edit']);

    // Only the rows below, whatever the setup recorded.
    await auditSettled(app);
    await db.delete(auditLogs);

    const row = (
      values: Partial<typeof auditLogs.$inferInsert> & { createdAt: Date },
    ) => ({
      id: randomUUID(),
      companyId,
      userId: owner.id,
      action: 'CREATE_ROLE',
      description: 'Created a role',
      ...values,
    });
    const tied = [
      row({ createdAt: at(1), userId: null }),
      row({ createdAt: at(1), userId: leaver.id }),
    ].sort((x, y) => y.id.localeCompare(x.id));

    seeded = await db
      .insert(auditLogs)
      .values([
        row({
          createdAt: at(5),
          action: 'UPDATE_ROLE',
          description: 'Updated a role',
          entityId: 'role-1',
          before: { name: 'Old', permissions: [] },
          after: { name: 'New', permissions: ['users.view'] },
        }),
        row({ createdAt: at(4), userId: leaver.id }),
        row({
          createdAt: at(3),
          action: 'DELETE_ROLE',
          description: 'Deleted a role',
        }),
        ...tied,
      ])
      .returning();

    // Own-account records have no company.
    await db.insert(auditLogs).values(
      row({
        createdAt: at(6),
        companyId: null,
        action: 'UPDATE_PROFILE',
        description: 'Updated their profile',
      }),
    );

    await auth(http().delete('/auth/me'), leaver)
      .send({ password: PASSWORD })
      .expect(204);
    // Deleting the account may record its own actions, without a company.
    await auditSettled(app);
  });

  afterAll(() => close());

  describe('GET /audit-logs', () => {
    it("lists the company's records, newest first, ties by id", async () => {
      const body = await list();

      expect(body.items.map((item) => item.id)).toEqual(
        seeded.map((r) => r.id),
      );
      expect(body.total).toBe(5);
      expect(body.nextCursor).toBeNull();
      expect(body.items[0]).toEqual({
        id: seeded[0].id,
        action: 'UPDATE_ROLE',
        description: 'Updated a role',
        user: { id: owner.id, name: 'audit_owner' },
        entityId: 'role-1',
        before: { name: 'Old', permissions: [] },
        after: { name: 'New', permissions: ['users.view'] },
        createdAt: '2025-01-05T12:30:15.000Z',
      });
      expect(body.items[2]).toMatchObject({
        entityId: null,
        before: null,
        after: null,
      });
    });

    it('names a deleted account and answers null without a user, never the email', async () => {
      const { items } = await list();

      expect(items[1].user).toEqual({ id: leaver.id, name: 'audit_leaver' });
      expect(items.filter((item) => item.user === null)).toHaveLength(1);
      expect(JSON.stringify(items)).not.toContain('@');
    });

    it('records what AuditService receives', async () => {
      const spare = await signUp('audit_spare');
      const mine = await http()
        .get('/companies/mine')
        .set('Authorization', `Bearer ${spare.token}`)
        .expect(200);
      const own = mine.body[0].id as string;
      await auditSettled(app);
      await db.delete(auditLogs).where(eq(auditLogs.companyId, own));

      app.get(AuditService, { strict: false }).record({
        action: AuditAction.INVITE_USER,
        userId: spare.id,
        companyId: own,
        entityId: 'invitation-1',
        after: { email: 'someone', password: 'hidden' },
      });
      await auditSettled(app);

      const { body } = await auth(http().get('/audit-logs'), spare, own).expect(
        200,
      );
      expect(body.total).toBe(1);
      expect(body.items[0]).toMatchObject({
        action: 'INVITE_USER',
        description: 'Invited a user',
        user: { id: spare.id, name: 'audit_spare' },
        entityId: 'invitation-1',
        before: null,
        after: { email: 'someone' },
      });
      expect(body.items[0].after).not.toHaveProperty('password');
    });

    it('pages by cursor and by number, ascending too', async () => {
      const all = seeded.map((r) => r.id);
      for (const sort of ['-createdAt', 'createdAt']) {
        const expected = sort === 'createdAt' ? [...all].reverse() : all;
        const seen: string[] = [];
        let after: string | null = null;
        do {
          const page: Awaited<ReturnType<typeof list>> = await list({
            sort,
            limit: '2',
            ...(after ? { after } : {}),
          });
          expect(page.total).toBe(5);
          seen.push(...page.items.map((item) => item.id));
          after = page.nextCursor;
        } while (after);
        expect(seen, sort).toEqual(expected);
      }

      expect(await ids({ limit: '2', page: '2' })).toEqual(all.slice(2, 4));
      expect(await ids({ limit: '2', page: '4' })).toEqual([]);
    });

    it('filters by action, user and period, the total included', async () => {
      const all = seeded.map((r) => r.id);
      const expectFilter = async (
        query: Record<string, string>,
        expected: string[],
      ) => {
        const body = await list(query);
        expect(body.items.map((item) => item.id)).toEqual(expected);
        expect(body.total).toBe(expected.length);
      };

      await expectFilter({ action: 'DELETE_ROLE' }, [all[2]]);
      await expectFilter({ action: 'DEACTIVATE_USER' }, []);
      await expectFilter({ userId: owner.id.toUpperCase() }, [all[0], all[2]]);
      // `from` is included, `to` is not.
      await expectFilter(
        { from: at(3).toISOString(), to: at(5).toISOString() },
        [all[1], all[2]],
      );
      await expectFilter({ from: '2025-01-04T07:30:15-05:00' }, [
        all[0],
        all[1],
      ]);
      await expectFilter({ to: at(1).toISOString() }, []);
      await expectFilter(
        { from: at(3).toISOString(), to: at(3).toISOString() },
        [],
      );
      await expectFilter({ userId: owner.id, action: 'CREATE_ROLE' }, []);
    });

    it('keeps the cursor position when a filter leaves its item out', async () => {
      const { items, total } = await list({
        userId: owner.id,
        after: seeded[1].id,
      });

      expect(items.map((item) => item.id)).toEqual([seeded[2].id]);
      expect(total).toBe(2);
    });

    it('answers 400 to an invalid query', async () => {
      const invalid: Record<string, string>[] = [
        { action: 'NOPE' },
        { action: 'UPDATE_PROFILE' },
        { userId: 'nope' },
        { from: 'yesterday' },
        { from: '2025-01-01' },
        { from: '2025-01-01T10:00:00' },
        { to: '2025-02-30T10:00:00Z' },
        // Year 0 is a valid Date but not a PostgreSQL timestamp.
        { from: '0000-01-01T00:00:00Z' },
        { to: '0001-01-01T00:00:00+01:00' },
        { from: at(2).toISOString(), to: at(1).toISOString() },
        { limit: '0' },
        { limit: '101' },
        { page: '0' },
        { sort: 'action' },
        { q: 'role' },
        { after: 'nope' },
      ];

      for (const query of invalid) {
        const res = await auth(http().get('/audit-logs').query(query), owner);
        expect(res.status, JSON.stringify(query)).toBe(400);
      }

      const conflict = await auth(
        http().get('/audit-logs').query({ page: '1', after: seeded[0].id }),
        owner,
      ).expect(400);
      expect(conflict.body.code).toBe('pagination_conflict');

      const unknown = await auth(
        http().get('/audit-logs').query({ after: randomUUID() }),
        owner,
      ).expect(400);
      expect(unknown.body.code).toBe('invalid_cursor');
    });
  });

  describe('GET /audit-logs/actions', () => {
    it('lists the actions a company can see, with their descriptions', async () => {
      const { body } = await auth(
        http().get('/audit-logs/actions'),
        owner,
      ).expect(200);
      const actions = (body as { action: string }[]).map((a) => a.action);

      expect(actions).toHaveLength(18);
      expect(body).toContainEqual({
        action: 'CREATE_ROLE',
        description: 'Created a role',
      });
      for (const own of [
        'UPDATE_PROFILE',
        'UPDATE_AVATAR',
        'DELETE_AVATAR',
        'CHANGE_PASSWORD',
        'CHANGE_EMAIL',
        'DELETE_ACCOUNT',
      ]) {
        expect(actions).not.toContain(own);
      }
    });
  });

  describe.each(['/audit-logs', '/audit-logs/actions'])(
    'access to %s',
    (path) => {
      it('is for holders of audit.view in the header company', async () => {
        await auth(http().get(path), viewer).expect(200);
        await auth(http().get(path), outsider).expect(403);

        const noCompany = await http()
          .get(path)
          .set('Authorization', `Bearer ${owner.token}`)
          .expect(400);
        expect(noCompany.body.code).toBe('company_required');

        await http().get(path).expect(401);
      });
    },
  );

  it('has no route that writes records', async () => {
    for (const path of ['/audit-logs', `/audit-logs/${seeded[0].id}`]) {
      for (const method of ['post', 'put', 'patch', 'delete'] as const) {
        await auth(http()[method](path), owner).expect(404);
      }
    }
    expect((await list()).total).toBe(5);
  });
});
