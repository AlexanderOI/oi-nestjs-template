import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { and, asc, desc, eq, gt, isNull, type SQL, sql } from 'drizzle-orm';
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

// email-change-invitations S3: pending invitations are listed and cancelled
// by the company, and invited members show only their email.
describe('Pending invitations (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  const UNKNOWN = '00000000-0000-4000-8000-000000000000';
  const NOT_FOUND = {
    statusCode: 404,
    error: 'Not Found',
    message: 'Invitation not found',
  };
  const ESCALATION = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You can only grant, change or remove permissions you hold',
    code: 'permission_escalation',
  };
  const INVALID_INVITATION = {
    statusCode: 400,
    error: 'Bad Request',
    message: 'Invalid or expired invitation',
    code: 'invalid_invitation',
  };

  // owner holds Admin; manager holds Managers (users.*); deputy holds Full
  // (every company permission, not the Admin role); editor holds Editors
  // (users.view).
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

  const createRole = async (name: string, permissions: string[]) =>
    (await as(http().post('/roles'), owner).send({ name, permissions }).expect(201)).body.id as string;

  const join = async (username: string, roleIds: string[]) => {
    const user = await signUp(username);
    await invite(owner, user.email, roleIds).expect(201);
    await http()
      .post('/invitations/accept')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ token: invitationToken(user.email) })
      .expect(200);
    return user;
  };

  const invitationId = async (email: string, company = companyId) =>
    (
      await db
        .select({ id: invitations.id })
        .from(invitations)
        .where(and(eq(invitations.companyId, company), eq(invitations.email, email)))
    )[0].id;

  const status = async (userId: string) =>
    (
      await db
        .select({ status: memberships.status })
        .from(memberships)
        .where(and(eq(memberships.companyId, companyId), eq(memberships.userId, userId)))
    )[0]?.status ?? null;

  const list = async (by: SignedUpUser, query = 'limit=100') =>
    (await as(http().get(`/users/invitations?${query}`), by).expect(200)).body as {
      items: { invitationId: string; email: string }[];
      nextCursor: string | null;
      total: number;
    };

  const cancel = (by: SignedUpUser, id: string) =>
    as(http().delete(`/users/invitations/${id}`), by);

  // The pending invitation ids in the order GET /users/invitations promises
  // for `sort`: the field, then the id, both in its direction.
  const invitationIds = async (sort: string, where?: SQL) => {
    const by = sort.startsWith('-') ? desc : asc;
    const key = sort.replace('-', '') === 'email' ? invitations.email : invitations.createdAt;
    return (
      await db
        .select({ id: invitations.id })
        .from(invitations)
        .where(
          and(
            eq(invitations.companyId, companyId),
            isNull(invitations.acceptedAt),
            gt(invitations.expiresAt, sql`now()`),
            where,
          ),
        )
        .orderBy(by(key), by(invitations.id))
    ).map((row) => row.id);
  };

  const resend = (by: SignedUpUser, id: string) =>
    as(http().post(`/users/invitations/${id}/resend`), by);

  const acceptAs = (user: SignedUpUser, token: string) =>
    http().post('/invitations/accept').set('Authorization', `Bearer ${user.token}`).send({ token });

  const companyOf = async (user: SignedUpUser) =>
    (await http().get('/companies/mine').set('Authorization', `Bearer ${user.token}`).expect(200)).body[0]
      .id as string;

  beforeAll(async () => {
    ({ app, db, mailbox, close } = await createTestApp());
    owner = await signUp('owner');
    companyId = (
      await http().get('/companies/mine').set('Authorization', `Bearer ${owner.token}`).expect(200)
    ).body[0].id;
    adminRoleId = (await as(http().get('/roles'), owner).expect(200)).body[0].id;
    managersId = await createRole('Managers', ['users.view', 'users.create', 'users.edit', 'users.delete']);
    fullId = await createRole('Full', ALL_COMPANY_PERMISSIONS);
    editorsId = await createRole('Editors', ['users.view']);
    powerfulId = await createRole('Powerful', ['company.edit']);
    manager = await join('manager', [managersId]);
    deputy = await join('deputy', [fullId]);
    editor = await join('editor', [editorsId]);
    root = await platformAdmin();
  });

  afterAll(() => close());

  describe('GET /users/invitations', () => {
    it('lists pending invitations with and without an account in the same shape', async () => {
      const existing = await signUp('has_account');
      await invite(manager, existing.email, [editorsId]).expect(201);
      await invite(manager, 'no.account@example.com', [editorsId]).expect(201);

      const { items } = await list(editor);
      const byEmail = Object.fromEntries(items.map((i) => [i.email, i]));
      const shape = (email: string) => ({
        invitationId: expect.any(String),
        email,
        roles: [{ id: editorsId, name: 'Editors' }],
        expiresAt: expect.any(String),
        invitedBy: { id: manager.id, name: manager.username },
        createdAt: expect.any(String),
      });
      expect(byEmail[existing.email]).toEqual(shape(existing.email));
      expect(byEmail['no.account@example.com']).toEqual(shape('no.account@example.com'));
      expect(Object.keys(byEmail[existing.email]).sort()).toEqual(
        Object.keys(byEmail['no.account@example.com']).sort(),
      );
      expect(byEmail[existing.email].invitationId).toBe(await invitationId(existing.email));
    });

    it('leaves out accepted and expired invitations, and invitations of other companies', async () => {
      await invite(owner, 'expired@example.com').expect(201);
      await db
        .update(invitations)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(invitations.email, 'expired@example.com'));
      await invite(owner, 'accepted@example.com').expect(201);
      await http()
        .post('/invitations/accept')
        .send({ token: invitationToken('accepted@example.com'), password: PASSWORD })
        .expect(200);
      const other = await signUp('other_list');
      const otherCompany = (
        await http().get('/companies/mine').set('Authorization', `Bearer ${other.token}`)
      ).body[0].id as string;
      await invite(other, 'elsewhere@example.com', [], otherCompany).expect(201);

      const emails = (await list(owner)).items.map((i) => i.email);
      expect(emails).not.toContain('expired@example.com');
      expect(emails).not.toContain('accepted@example.com');
      expect(emails).not.toContain('elsewhere@example.com');
      // Each company's own members are not invitations.
      expect(emails).not.toContain(editor.email);
    });

    it('shows only the roles still in the company, and a null inviter once deleted', async () => {
      const doomed = await createRole('Doomed', ['users.view']);
      const gone = await platformAdmin();
      await invite(gone, 'roles_left@example.com', [doomed, editorsId]).expect(201);
      await as(http().delete(`/roles/${doomed}`), owner).expect(204);
      await db.delete(users).where(eq(users.id, gone.id));

      const item = (await list(owner)).items.find((i) => i.email === 'roles_left@example.com');
      expect(item).toMatchObject({
        roles: [{ id: editorsId, name: 'Editors' }],
        invitedBy: null,
      });
    });

    it('pages newest first with limit and after', async () => {
      const all = (await list(owner)).items.map((i) => i.invitationId);
      expect(all).toEqual(await invitationIds('-createdAt'));
      expect(all.length).toBeGreaterThan(2);
      const first = await list(owner, 'limit=2');
      expect(first.items.map((i) => i.invitationId)).toEqual(all.slice(0, 2));
      expect(first.nextCursor).toBe(all[1]);
      const second = await list(owner, `limit=2&after=${first.nextCursor}`);
      expect(second.items.map((i) => i.invitationId)).toEqual(all.slice(2, 4));
    });

    it('jumps to a page with `page`, and gives the total either way', async () => {
      const all = await list(owner);
      const ids = all.items.map((i) => i.invitationId);
      expect(all.total).toBe(ids.length);

      const second = await list(owner, 'limit=2&page=2');
      expect(second.items.map((i) => i.invitationId)).toEqual(ids.slice(2, 4));
      expect(second.total).toBe(ids.length);

      const both = await as(
        http().get(`/users/invitations?page=1&after=${ids[0]}`),
        owner,
      ).expect(400);
      expect(both.body.code).toBe('pagination_conflict');
      await as(http().get('/users/invitations?page=0'), owner).expect(400);
    });

    it('validates the query, and needs users.view in the company', async () => {
      await as(http().get('/users/invitations?limit=0'), owner).expect(400);
      await as(http().get('/users/invitations?after=nope'), owner).expect(400);
      const nobody = await join('no_view', []);
      await as(http().get('/users/invitations'), nobody).expect(403);
      await http().get('/users/invitations').set('Authorization', `Bearer ${owner.token}`).expect(400);
      await http().get('/users/invitations').expect(401);
    });
  });

  describe('DELETE /users/invitations/:invitationId', () => {
    it('cancels an invitation: the link dies and the invited membership goes', async () => {
      const existing = await signUp('cancel_me');
      await invite(manager, existing.email, [editorsId]).expect(201);
      await invite(manager, 'cancel_new@example.com', [editorsId]).expect(201);
      const tokens = [invitationToken(existing.email), invitationToken('cancel_new@example.com')];
      expect(await status(existing.id)).toBe('invited');

      for (const email of [existing.email, 'cancel_new@example.com']) {
        const res = await cancel(manager, await invitationId(email)).expect(204);
        expect(res.text).toBe('');
      }

      expect(await status(existing.id)).toBeNull();
      await as(http().get(`/users/${existing.id}`), owner).expect(404);
      const emails = (await list(owner)).items.map((i) => i.email);
      expect(emails).not.toContain(existing.email);
      expect(emails).not.toContain('cancel_new@example.com');
      const accepted = await http()
        .post('/invitations/accept')
        .set('Authorization', `Bearer ${existing.token}`)
        .send({ token: tokens[0] })
        .expect(400);
      expect(accepted.body).toEqual(INVALID_INVITATION);
      expect(
        (await http().post('/invitations/accept').send({ token: tokens[1], password: PASSWORD }).expect(400))
          .body,
      ).toEqual(INVALID_INVITATION);
      // The company can invite the same email again.
      await invite(manager, existing.email, [editorsId]).expect(201);
      expect(await status(existing.id)).toBe('invited');
    });

    it('never removes an active or disabled membership of the same email', async () => {
      // An active and a disabled member move their account to an email that
      // already had a pending invitation to this company.
      const active = await join('moves_active', []);
      const disabled = await join('moves_disabled', []);
      await as(http().post(`/users/${disabled.id}/deactivate`), owner).expect(200);
      for (const [user, email] of [
        [active, 'moved_active@example.com'],
        [disabled, 'moved_disabled@example.com'],
      ] as const) {
        await invite(owner, email).expect(201);
        await http()
          .post('/auth/change-email')
          .set('Authorization', `Bearer ${user.token}`)
          .send({ newEmail: email, currentPassword: PASSWORD })
          .expect(202);
        const token = mailbox
          .assertSent({ to: email, subject: 'Confirm your new email' })
          .link('/change-email')
          .searchParams.get('token')!;
        await http()
          .post('/auth/change-email/confirm')
          .set('Authorization', `Bearer ${user.token}`)
          .send({ token })
          .expect(200);
        await cancel(owner, await invitationId(email)).expect(204);
      }
      expect(await status(active.id)).toBe('active');
      expect(await status(disabled.id)).toBe('disabled');
    });

    it('refuses cancelling roles the caller could not assign, and Admin to non-Admins, changing nothing', async () => {
      await invite(owner, 'powerful_inv@example.com', [powerfulId]).expect(201);
      await invite(owner, 'admin_inv@example.com', [adminRoleId]).expect(201);
      const before = await rows();

      // Managers lack company.edit; Full holds every permission but not Admin.
      expect((await cancel(manager, await invitationId('powerful_inv@example.com')).expect(403)).body).toEqual(
        ESCALATION,
      );
      expect((await cancel(manager, await invitationId('admin_inv@example.com')).expect(403)).body).toEqual(
        ESCALATION,
      );
      expect((await cancel(deputy, await invitationId('admin_inv@example.com')).expect(403)).body).toEqual(
        ESCALATION,
      );
      // users.view is not users.create.
      await cancel(editor, await invitationId('powerful_inv@example.com')).expect(403);

      expect(await rows()).toEqual(before);
      await cancel(deputy, await invitationId('powerful_inv@example.com')).expect(204);
      // The platform admin is not a member, yet may cancel the Admin role.
      await cancel(root, await invitationId('admin_inv@example.com')).expect(204);
    });

    it('checks only the roles still in the company', async () => {
      const doomed = await createRole('Doomed2', ['company.edit']);
      await invite(owner, 'doomed_inv@example.com', [doomed]).expect(201);
      await as(http().delete(`/roles/${doomed}`), owner).expect(204);
      await cancel(manager, await invitationId('doomed_inv@example.com')).expect(204);
    });

    it('answers unknown, accepted, expired and other company ids with the same 404, changing nothing', async () => {
      await invite(owner, 'expired_cancel@example.com').expect(201);
      await db
        .update(invitations)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(invitations.email, 'expired_cancel@example.com'));
      await invite(owner, 'accepted_cancel@example.com').expect(201);
      await http()
        .post('/invitations/accept')
        .send({ token: invitationToken('accepted_cancel@example.com'), password: PASSWORD })
        .expect(200);
      const other = await signUp('other_cancel');
      const otherCompany = (
        await http().get('/companies/mine').set('Authorization', `Bearer ${other.token}`)
      ).body[0].id as string;
      await invite(other, 'foreign_cancel@example.com', [], otherCompany).expect(201);
      const ids = [
        UNKNOWN,
        await invitationId('expired_cancel@example.com'),
        await invitationId('accepted_cancel@example.com'),
        await invitationId('foreign_cancel@example.com', otherCompany),
      ];
      const before = await rows();
      const unknown = await cancel(owner, UNKNOWN).expect(404);
      expect(unknown.body).toEqual(NOT_FOUND);

      for (const user of [owner, root]) {
        for (const id of ids) {
          const res = await cancel(user, id).expect(404);
          expect(res.text).toBe(unknown.text);
        }
      }
      await cancel(owner, 'not-a-uuid').expect(400);

      expect(await rows()).toEqual(before);
    });
  });

  describe('POST /users/invitations/:invitationId/resend', () => {
    it('sends a new link with the same roles; the previous one stops working', async () => {
      const invited = await signUp('resend_me');
      await invite(owner, invited.email, [editorsId]).expect(201);
      const first = invitationToken(invited.email);

      const res = await resend(manager, await invitationId(invited.email)).expect(200);
      expect(res.body).toEqual({ email: invited.email, expiresAt: expect.any(String) });
      const second = invitationToken(invited.email);
      expect(second).not.toBe(first);

      expect((await acceptAs(invited, first).expect(400)).body).toEqual(INVALID_INVITATION);
      await acceptAs(invited, second).expect(200);
      expect((await as(http().get(`/users/${invited.id}`), owner).expect(200)).body.roles).toEqual([
        { id: editorsId, name: 'Editors' },
      ]);
    });

    // Resending is how an expired invitation gets a fresh link; cancelling
    // one is 404, since its link is already dead.
    it('gives an expired invitation a fresh 72 h link', async () => {
      await invite(owner, 'resend_expired@example.com', [editorsId]).expect(201);
      const id = await invitationId('resend_expired@example.com');
      await db
        .update(invitations)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(invitations.id, id));

      const { body } = await resend(manager, id).expect(200);
      expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 71 * 3600_000);
      expect((await list(owner)).items.map((i) => i.invitationId)).toContain(id);
      await http()
        .post('/invitations/accept')
        .send({ token: invitationToken('resend_expired@example.com'), password: PASSWORD })
        .expect(200);
    });

    it('refuses roles the caller could not assign, changing and sending nothing', async () => {
      await invite(owner, 'resend_admin@example.com', [adminRoleId]).expect(201);
      await invite(owner, 'resend_powerful@example.com', [powerfulId]).expect(201);
      const sent = mailbox.mails.length;
      const before = await rows();
      const rowsOf = () => db.select().from(invitations).where(eq(invitations.companyId, companyId));
      const pending = await rowsOf();

      expect((await resend(manager, await invitationId('resend_powerful@example.com')).expect(403)).body).toEqual(
        ESCALATION,
      );
      expect((await resend(deputy, await invitationId('resend_admin@example.com')).expect(403)).body).toEqual(
        ESCALATION,
      );
      await resend(editor, await invitationId('resend_powerful@example.com')).expect(403);

      expect(await rows()).toEqual(before);
      expect(await rowsOf()).toEqual(pending);
      expect(mailbox.mails).toHaveLength(sent);
      await resend(root, await invitationId('resend_admin@example.com')).expect(200);
    });

    it('answers unknown, accepted and other company ids with the same 404', async () => {
      await invite(owner, 'resend_accepted@example.com').expect(201);
      await http()
        .post('/invitations/accept')
        .send({ token: invitationToken('resend_accepted@example.com'), password: PASSWORD })
        .expect(200);
      const other = await signUp('other_resend');
      const otherCompany = await companyOf(other);
      await invite(other, 'resend_foreign@example.com', [], otherCompany).expect(201);
      const sent = mailbox.mails.length;
      const before = await rows();
      const unknown = await resend(owner, UNKNOWN).expect(404);
      expect(unknown.body).toEqual(NOT_FOUND);

      for (const id of [
        await invitationId('resend_accepted@example.com'),
        await invitationId('resend_foreign@example.com', otherCompany),
      ]) {
        expect((await resend(owner, id).expect(404)).text).toBe(unknown.text);
      }
      await resend(owner, 'nope').expect(400);
      expect(await rows()).toEqual(before);
      expect(mailbox.mails).toHaveLength(sent);
    });
  });

  // email-change-invitations L6: invitations are managed only under
  // /users/invitations, the same way whether or not the email has an account.
  describe('invitations with and without an account', () => {
    it('cannot be told apart through GET /users, GET /users/invitations, invite, resend or cancel', async () => {
      const account = await signUp('enum_account');
      const emails = [account.email, 'enum_none@example.com'];
      const strip = (body: Record<string, unknown>) =>
        JSON.parse(
          JSON.stringify(body)
            .replaceAll(account.email, 'EMAIL')
            .replaceAll('enum_none@example.com', 'EMAIL')
            .replace(/"\d{4}-\d\d-\d\dT[^"]+"/g, '"DATE"')
            .replace(/"[0-9a-f]{8}-[0-9a-f-]{27}"/g, (id) =>
              id === `"${editorsId}"` || id === `"${owner.id}"` ? id : '"ID"',
            ),
        ) as unknown;

      const invited = await Promise.all(emails.map((e) => invite(owner, e, [editorsId])));
      expect(invited.map((r) => r.status)).toEqual([201, 201]);
      expect(strip(invited[0].body)).toEqual(strip(invited[1].body));

      for (const email of emails) {
        const found = await as(http().get('/users').query({ q: email }), owner).expect(200);
        expect(found.body).toEqual({ items: [], nextCursor: null, total: 0 });
      }
      const all = (await as(http().get('/users?limit=100'), owner).expect(200)).body.items.map(
        (m: { email: string }) => m.email,
      );
      expect(all).not.toContain(account.email);

      const items = (await list(owner)).items.filter((i) => emails.includes(i.email));
      expect(items).toHaveLength(2);
      expect(strip(items[0])).toEqual(strip(items[1]));

      const resent = await Promise.all(emails.map(async (e) => resend(owner, await invitationId(e))));
      expect(resent.map((r) => r.status)).toEqual([200, 200]);
      expect(strip(resent[0].body)).toEqual(strip(resent[1].body));

      const cancelled = await Promise.all(emails.map(async (e) => cancel(owner, await invitationId(e))));
      expect(cancelled.map((r) => [r.status, r.text])).toEqual([
        [204, ''],
        [204, ''],
      ]);
    });

    it('an invited account that changes its email leaves no invited membership; its invitation stays to the old address', async () => {
      const mover = await signUp('mover');
      await invite(owner, mover.email, [editorsId]).expect(201);
      expect(await status(mover.id)).toBe('invited');
      const newEmail = 'mover.new@example.com';
      await http()
        .post('/auth/change-email')
        .set('Authorization', `Bearer ${mover.token}`)
        .send({ newEmail, currentPassword: PASSWORD })
        .expect(202);
      const token = mailbox
        .assertSent({ to: newEmail, subject: 'Confirm your new email' })
        .link('/change-email')
        .searchParams.get('token')!;
      await http()
        .post('/auth/change-email/confirm')
        .set('Authorization', `Bearer ${mover.token}`)
        .send({ token })
        .expect(200);

      expect(await status(mover.id)).toBeNull();
      expect((await as(http().get('/users').query({ q: newEmail }), owner).expect(200)).body.items).toEqual([]);
      await as(http().get(`/users/${mover.id}`), owner).expect(404);
      const pending = (await list(owner)).items.map((i) => i.email);
      expect(pending).toContain(mover.email);
      expect(pending).not.toContain(newEmail);
      await cancel(owner, await invitationId(mover.email)).expect(204);
      expect(await status(mover.id)).toBeNull();
    });

    it("leaves the same email's invitation in another company", async () => {
      const both = await signUp('two_companies');
      const other = await signUp('other_owner');
      const otherCompany = await companyOf(other);
      await invite(owner, both.email, [editorsId]).expect(201);
      await invite(other, both.email, [], otherCompany).expect(201);
      const tokenB = invitationToken(both.email);
      const membershipIn = async (company: string) =>
        (
          await db
            .select({ status: memberships.status })
            .from(memberships)
            .where(and(eq(memberships.companyId, company), eq(memberships.userId, both.id)))
        )[0]?.status ?? null;

      await cancel(owner, await invitationId(both.email)).expect(204);

      expect(await membershipIn(companyId)).toBeNull();
      expect(await membershipIn(otherCompany)).toBe('invited');
      const inB = await as(http().get('/users/invitations?limit=100'), other, otherCompany).expect(200);
      expect(inB.body.items.map((i: { email: string }) => i.email)).toEqual([both.email]);
      await acceptAs(both, tokenB).expect(200);
      expect(await membershipIn(otherCompany)).toBe('active');
    });

    it('cancels by an upper-case id once', async () => {
      await invite(owner, 'upper_case@example.com').expect(201);
      const id = await invitationId('upper_case@example.com');
      await cancel(owner, id.toUpperCase()).expect(204);
      expect((await cancel(owner, id.toUpperCase()).expect(404)).body).toEqual(NOT_FOUND);
      expect((await cancel(owner, id).expect(404)).body).toEqual(NOT_FOUND);
    });
  });

  // email-change-invitations L6: regressions found by the T2 verify.
  describe('L6 regressions', () => {
    const membershipIn = async (company: string, userId: string) =>
      (
        await db
          .select({ status: memberships.status })
          .from(memberships)
          .where(and(eq(memberships.companyId, company), eq(memberships.userId, userId)))
      )[0]?.status ?? null;

    // Requests the change to `newEmail` and confirms it; resolves to the confirm response.
    const changeEmail = async (user: SignedUpUser, newEmail: string) => {
      await http()
        .post('/auth/change-email')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ newEmail, currentPassword: PASSWORD })
        .expect(202);
      const token = mailbox
        .assertSent({ to: newEmail, subject: 'Confirm your new email' })
        .link('/change-email')
        .searchParams.get('token')!;
      return http()
        .post('/auth/change-email/confirm')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ token });
    };

    it('answers an invited account on every /users/:userId route exactly like a non-member, changing nothing', async () => {
      const invited = await signUp('l6_invited');
      await invite(owner, invited.email, [editorsId]).expect(201);
      const outsider = await signUp('l6_outsider');
      const routes = (id: string) => [
        () => as(http().get(`/users/${id}`), owner),
        () => as(http().put(`/users/${id}/roles`), owner).send({ roleIds: [editorsId] }),
        () => as(http().post(`/users/${id}/deactivate`), owner),
        () => as(http().post(`/users/${id}/reactivate`), owner),
        () => as(http().post(`/users/${id}/password-reset`), owner),
      ];
      const sent = mailbox.mails.length;
      const before = await rows();

      const asInvited = routes(invited.id);
      const asOutsider = routes(outsider.id);
      for (const [i, route] of asInvited.entries()) {
        const res = await route().expect(404);
        expect(res.text).toBe((await asOutsider[i]().expect(404)).text);
      }
      // The old resend route is gone.
      await as(http().post(`/users/${invited.id}/invitation`), owner).expect(404);

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mailbox.mails).toHaveLength(sent);
      expect(await rows()).toEqual(before);
      expect(await membershipIn(companyId, invited.id)).toBe('invited');
    });

    it('an email change drops only invited memberships, in every company, and leaves the invitations to the old address', async () => {
      const mover = await signUp('l6_mover');
      const ownerB = await signUp('l6_owner_b');
      const companyB = await companyOf(ownerB);
      const ownerC = await signUp('l6_owner_c');
      const companyC = await companyOf(ownerC);
      await invite(owner, mover.email, [editorsId]).expect(201);
      await invite(ownerB, mover.email, [], companyB).expect(201);
      await invite(ownerC, mover.email, [], companyC).expect(201);
      await acceptAs(mover, invitationToken(mover.email)).expect(200);
      expect(await membershipIn(companyC, mover.id)).toBe('active');
      const oldEmail = mover.email;

      expect((await changeEmail(mover, 'l6_mover.new@example.com')).status).toBe(200);

      expect(await membershipIn(companyId, mover.id)).toBeNull();
      expect(await membershipIn(companyB, mover.id)).toBeNull();
      expect(await membershipIn(companyC, mover.id)).toBe('active');

      // A's invitation still goes to the old address and joins nobody.
      const toOld = mailbox.filter({ to: oldEmail }).length;
      const before = await rows();
      const { body } = await resend(owner, await invitationId(oldEmail)).expect(200);
      expect(body.email).toBe(oldEmail);
      expect(mailbox.filter({ to: oldEmail })).toHaveLength(toOld + 1);
      expect(
        mailbox
          .filter({ to: 'l6_mover.new@example.com' })
          .filter((m) => m.subject.startsWith('You are invited')),
      ).toHaveLength(0);
      expect(await rows()).toEqual(before);
      expect(await membershipIn(companyId, mover.id)).toBeNull();
    });

    it('a confirm that fails with 409 email_taken keeps the invited membership', async () => {
      const mover = await signUp('l6_taken');
      await invite(owner, mover.email).expect(201);
      const target = 'l6_taken.new@example.com';
      await http()
        .post('/auth/change-email')
        .set('Authorization', `Bearer ${mover.token}`)
        .send({ newEmail: target, currentPassword: PASSWORD })
        .expect(202);
      const token = mailbox
        .assertSent({ to: target, subject: 'Confirm your new email' })
        .link('/change-email')
        .searchParams.get('token')!;
      // The address is signed up meanwhile.
      await http()
        .post('/auth/sign-up')
        .send({ email: target, username: 'l6_taker', name: 'Taker', password: PASSWORD })
        .expect(201);

      const res = await http()
        .post('/auth/change-email/confirm')
        .set('Authorization', `Bearer ${mover.token}`)
        .send({ token })
        .expect(409);
      expect(res.body.code).toBe('email_taken');
      expect(await membershipIn(companyId, mover.id)).toBe('invited');
      expect((await list(owner)).items.map((i) => i.email)).toContain(mover.email);
    });

    it('resend checks escalation on the roles still in the company and keeps only those', async () => {
      const lacking = await createRole('L6Lacking', ['company.edit']);
      const email = 'l6_resend_roles@example.com';
      await invite(owner, email, [lacking, editorsId]).expect(201);
      const id = await invitationId(email);
      const roleIds = async () =>
        (await db.select({ roleIds: invitations.roleIds }).from(invitations).where(eq(invitations.id, id)))[0]
          .roleIds;

      expect((await resend(manager, id).expect(403)).body).toEqual(ESCALATION);
      expect([...(await roleIds())].sort()).toEqual([lacking, editorsId].sort());

      await as(http().delete(`/roles/${lacking}`), owner).expect(204);
      await resend(manager, id).expect(200);
      expect(await roleIds()).toEqual([editorsId]);
    });
  });

  // frontend-readiness S4 (T5): newest first by default, `sort` by createdAt
  // or email, `q` by email; `after` stays the id of the last invitation.
  describe('GET /users/invitations sort and search', () => {
    const sortList = (query: Record<string, string | number>, by = editor) =>
      as(http().get('/users/invitations').query(query), by);

    beforeAll(async () => {
      for (const email of ['zz.sort@example.com', 'aa.sort@example.com', 'mm_sort%@example.com']) {
        await invite(owner, email).expect(201);
      }
    });

    it('lists the last invitation sent first, a resent one moving to the top', async () => {
      const oldest = (await invitationIds('createdAt'))[0];

      await resend(owner, oldest).expect(200);
      const { body } = await sortList({ limit: 1 }).expect(200);

      expect(body.items.map((i: { invitationId: string }) => i.invitationId)).toEqual([oldest]);
      expect(body.nextCursor).toBe(oldest);
      const newestFirst = await invitationIds('-createdAt');
      expect(body.total).toBe(newestFirst.length);
      expect((await list(editor)).items.map((i) => i.invitationId)).toEqual(newestFirst);
    });

    it.each(['createdAt', '-createdAt', 'email', '-email'])(
      'orders by sort=%s and walks every page by cursor without repeating or skipping',
      async (sort) => {
        const expected = await invitationIds(sort);

        const walked = await walkPages<{ invitationId: string }>(
          (after) => sortList({ limit: 2, sort, ...(after ? { after } : {}) }),
          (i) => i.invitationId,
        );

        expect(walked.ids).toEqual(expected);
        expect(new Set(walked.ids).size).toBe(expected.length);
        expect(walked.pages).toBe(Math.ceil(expected.length / 2));
        expect(new Set(walked.totals)).toEqual(new Set([expected.length]));
      },
    );

    it('jumps to a page with `page` in the sorted order', async () => {
      const expected = await invitationIds('email');

      const { body } = await sortList({ limit: 2, page: 2, sort: 'email' }).expect(200);

      expect(body.items.map((i: { invitationId: string }) => i.invitationId)).toEqual(
        expected.slice(2, 4),
      );
      expect(body.nextCursor).toBe(expected[3]);
      expect(body.total).toBe(expected.length);
    });

    it('searches the email ignoring case, with the total of the matches', async () => {
      const found = await sortList({ q: ' .SORT@ ', sort: '-email' }).expect(200);
      expect(found.body).toMatchObject({ nextCursor: null, total: 2 });
      expect(found.body.items.map((i: { email: string }) => i.email)).toEqual([
        'zz.sort@example.com',
        'aa.sort@example.com',
      ]);

      const sorts = await invitationIds('email', sql`${invitations.email} like '%sort%'`);
      expect(sorts).toHaveLength(3);
      const walked = await walkPages<{ invitationId: string }>(
        (after) => sortList({ q: 'SORT', sort: 'email', limit: 1, ...(after ? { after } : {}) }),
        (i) => i.invitationId,
      );
      expect(walked.ids).toEqual(sorts);
      expect(new Set(walked.totals)).toEqual(new Set([3]));

      const literal = await sortList({ q: '_sort%' }).expect(200);
      expect(literal.body.items.map((i: { email: string }) => i.email)).toEqual([
        'mm_sort%@example.com',
      ]);
      expect((await sortList({ q: 'nobody' }).expect(200)).body).toEqual({
        items: [],
        nextCursor: null,
        total: 0,
      });
    });

    it('rejects a field it does not sort by', async () => {
      for (const sort of ['name', 'expiresAt', '-id']) {
        const { body } = await sortList({ sort }).expect(400);
        expect(body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: [
            'sort must be one of the following values: createdAt, -createdAt, email, -email',
          ],
        });
      }
    });

    it('answers 400 invalid_cursor for an `after` that is no invitation of the company', async () => {
      const other = await signUp('other_cursor');
      const otherCompany = await companyOf(other);
      await invite(other, 'other.cursor@example.com', [], otherCompany).expect(201);
      const elsewhere = await invitationId('other.cursor@example.com', otherCompany);

      for (const after of [UNKNOWN, elsewhere, owner.id]) {
        const { body } = await sortList({ after }).expect(400);
        expect(body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: '`after` is not an item of this list',
          code: 'invalid_cursor',
        });
      }
    });

    it('resumes after an invitation accepted since the previous page', async () => {
      const expected = await invitationIds('email');
      const first = await sortList({ limit: 1, sort: 'email' }).expect(200);
      const cursor = first.body.nextCursor as string;
      expect(cursor).toBe(expected[0]);

      await db.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, cursor));
      const next = await sortList({ limit: 100, sort: 'email', after: cursor }).expect(200);

      expect(next.body.items.map((i: { invitationId: string }) => i.invitationId)).toEqual(
        expected.slice(1),
      );
      expect(next.body.total).toBe(expected.length - 1);
    });
  });
});
