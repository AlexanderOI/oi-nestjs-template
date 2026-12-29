import type { INestApplication } from '@nestjs/common';
import type { InMemoryMailTransport } from '@nestjs/mail';
import { and, eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { InvitationService } from '#/modules/invitation/invitation.service';
import {
  auditLogs,
  companies,
  invitations,
  membershipRoles,
  memberships,
  rolePermissions,
  roles,
} from '#/schema';
import { ALL_COMPANY_PERMISSIONS } from '#/modules/authorization/permissions';
import {
  e2eHelpers,
  PASSWORD,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { auditSettled } from './support/audit.js';
import { createTestApp } from './support/test-app.js';

// Two companies, A and B, each with an Admin, a member with a custom role and a
// pending invitation. Every endpoint is probed across the
// boundary: none lists, reads or changes the other company's data. The setup
// invites through InvitationService.invite(), the module's exported entry
// point; the HTTP route (POST /users) is probed in the users block.
describe('Company isolation (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let mailbox: InMemoryMailTransport;
  let storage: TestApp['storage'];
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  const UNKNOWN_COMPANY = '00000000-0000-4000-8000-000000000000';
  const B_EARLIER_SLUG = 'company-b-earlier';
  const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
  const NOT_A_MEMBER = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'You are not a member of this company',
    code: 'not_a_member',
  };

  interface Side {
    company: { id: string; name: string; slug: string };
    admin: SignedUpUser;
    member: SignedUpUser;
    role: { id: string; name: string };
    pendingEmail: string;
  }
  let a: Side;
  let b: Side;
  // Active in both companies, with a different role in each.
  let both: SignedUpUser;
  // B's pending invitation (to b.pendingEmail).
  let invitationB: string;

  const auth = (req: request.Test, user: SignedUpUser, companyId?: string) => {
    req.set('Authorization', `Bearer ${user.token}`);
    return companyId ? req.set('X-Company-Id', companyId) : req;
  };

  const invitationToken = (to: string) => {
    const mail = mailbox.filter({ to }).at(-1);
    if (!mail) throw new Error(`No email to ${to}`);
    return mail.link('/accept-invitation').searchParams.get('token')!;
  };

  const accept = (body: object, bearer?: SignedUpUser) => {
    const req = http().post('/invitations/accept');
    return (bearer ? auth(req, bearer) : req).send(body);
  };

  const invite = (companyId: string, email: string, by: string, ids: string[] = []) =>
    app.get(InvitationService).invite(companyId, email, by, ids);

  const company = async (id: string) =>
    (
      await db
        .select({
          name: companies.name,
          slug: companies.slug,
          active: companies.active,
        })
        .from(companies)
        .where(eq(companies.id, id))
    )[0];

  const membership = async (companyId: string, userId: string) =>
    (
      await db
        .select({ status: memberships.status })
        .from(memberships)
        .where(
          and(
            eq(memberships.companyId, companyId),
            eq(memberships.userId, userId),
          ),
        )
    )[0]?.status ?? null;

  // A company created through POST /companies, a custom role in it (POST
  // /roles), a member who joined through an invitation with that role, and
  // an invitation still pending.
  const side = async (label: 'a' | 'b', permissions: string[]): Promise<Side> => {
    const admin = await signUp(`admin_${label}`);
    const { body } = await auth(http().post('/companies'), admin)
      .send({ name: `Company ${label.toUpperCase()}`, slug: `company-${label}` })
      .expect(201);
    const created = await auth(http().post('/roles'), admin, body.id)
      .send({ name: `role_${label}`, permissions })
      .expect(201);
    const role = { id: created.body.id as string, name: created.body.name as string };
    const member = await signUp(`member_${label}`);
    await invite(body.id, member.email, admin.id, [role.id]);
    await accept({ token: invitationToken(member.email) }, member).expect(200);
    const pendingEmail = `pending_${label}@example.com`;
    await invite(body.id, pendingEmail, admin.id, [role.id]);
    return {
      company: { id: body.id, name: body.name, slug: body.slug },
      admin,
      member,
      role,
      pendingEmail,
    };
  };

  beforeAll(async () => {
    ({ app, db, mailbox, storage, close } = await createTestApp());
    a = await side('a', ['users.view']);
    b = await side('b', ['roles.view']);
    // B had another slug before its current one.
    for (const slug of [B_EARLIER_SLUG, b.company.slug]) {
      await auth(http().patch(`/companies/${b.company.id}`), b.admin, b.company.id)
        .send({ slug })
        .expect(200);
    }
    await auth(http().put(`/companies/${b.company.id}/logo`), b.admin, b.company.id)
      .attach('logo', PNG, 'logo.png')
      .expect(200);
    both = await signUp('both_ab');
    await invite(a.company.id, both.email, a.admin.id, [a.role.id]);
    await accept({ token: invitationToken(both.email) }, both).expect(200);
    await invite(b.company.id, both.email, b.admin.id, [b.role.id]);
    await accept({ token: invitationToken(both.email) }, both).expect(200);
    [{ id: invitationB }] = await db
      .select({ id: invitations.id })
      .from(invitations)
      .where(
        and(eq(invitations.companyId, b.company.id), eq(invitations.email, b.pendingEmail)),
      );
  });

  afterAll(() => close());

  describe('GET /companies/mine', () => {
    it("lists only the caller's companies, with the roles it holds in each", async () => {
      const ids = async (user: SignedUpUser) =>
        ((await auth(http().get('/companies/mine'), user).expect(200)).body as {
          id: string;
        }[]).map((c) => c.id);

      // Admins also see their personal company, never the other side's.
      expect(await ids(a.admin)).toContain(a.company.id);
      expect(await ids(a.admin)).not.toContain(b.company.id);
      expect(await ids(b.admin)).toContain(b.company.id);
      expect(await ids(b.admin)).not.toContain(a.company.id);
      expect(await ids(a.member)).not.toContain(b.company.id);
      expect(await ids(b.member)).not.toContain(a.company.id);

      const { body } = await auth(http().get('/companies/mine'), both).expect(200);
      const listed = body.filter((c: { id: string }) =>
        [a.company.id, b.company.id].includes(c.id),
      );
      expect(listed).toEqual(
        expect.arrayContaining([
          { ...a.company, logoUrl: '', roles: ['role_a'], isAdmin: false },
          {
            ...b.company,
            logoUrl: expect.stringMatching(/\/public\/logos\/[0-9a-f-]{36}\.png$/),
            roles: ['role_b'],
            isAdmin: false,
          },
        ]),
      );
      expect(listed).toHaveLength(2);
    });
  });

  describe('X-Company-Id', () => {
    it("loads only that company's roles and permissions", async () => {
      const me = async (companyId: string) =>
        (await auth(http().get('/auth/me'), both, companyId).expect(200)).body;

      expect(await me(a.company.id)).toMatchObject({
        companyId: a.company.id,
        roles: [a.role],
        permissions: ['users.view'],
      });
      expect(await me(b.company.id)).toMatchObject({
        companyId: b.company.id,
        roles: [b.role],
        permissions: ['roles.view'],
      });
    });

    it("answers the other company exactly like an unknown one, on every authenticated route, changing nothing", async () => {
      const probes: [string, (user: SignedUpUser, companyId: string) => request.Test][] = [
        ['GET /auth/me', (u, c) => auth(http().get('/auth/me'), u, c)],
        ['GET /companies/mine', (u, c) => auth(http().get('/companies/mine'), u, c)],
        ['POST /companies', (u, c) => auth(http().post('/companies'), u, c).send({ name: 'Probe' })],
        ['PATCH /companies/:own', (u, c) =>
          auth(http().patch(`/companies/${a.company.id}`), u, c).send({ name: 'Probe' })],
        ['PATCH /companies/:other', (u, c) =>
          auth(http().patch(`/companies/${b.company.id}`), u, c).send({ name: 'Probe' })],
        ['GET /companies/by-slug/:other', (u, c) =>
          auth(http().get(`/companies/by-slug/${b.company.slug}`), u, c)],
        ['GET /companies/by-slug/:other-earlier', (u, c) =>
          auth(http().get(`/companies/by-slug/${B_EARLIER_SLUG}`), u, c)],
        ['PUT /companies/:own/logo', (u, c) =>
          auth(http().put(`/companies/${a.company.id}/logo`), u, c).attach('logo', PNG, 'logo.png')],
        ['PUT /companies/:other/logo', (u, c) =>
          auth(http().put(`/companies/${b.company.id}/logo`), u, c).attach('logo', PNG, 'logo.png')],
        ['DELETE /companies/:own/logo', (u, c) =>
          auth(http().delete(`/companies/${a.company.id}/logo`), u, c)],
        ['DELETE /companies/:other/logo', (u, c) =>
          auth(http().delete(`/companies/${b.company.id}/logo`), u, c)],
        ['GET /companies', (u, c) => auth(http().get('/companies'), u, c)],
        ['GET /companies/:other', (u, c) => auth(http().get(`/companies/${b.company.id}`), u, c)],
        ['POST /companies/:other/deactivate', (u, c) =>
          auth(http().post(`/companies/${b.company.id}/deactivate`), u, c)],
        ['POST /companies/:other/reactivate', (u, c) =>
          auth(http().post(`/companies/${b.company.id}/reactivate`), u, c)],
        ['POST /auth/change-password', (u, c) =>
          auth(http().post('/auth/change-password'), u, c).send({
            currentPassword: PASSWORD,
            newPassword: 'changed-123',
          })],
        ['POST /auth/change-email', (u, c) =>
          auth(http().post('/auth/change-email'), u, c).send({
            newEmail: 'probe-new@example.com',
            currentPassword: PASSWORD,
          })],
        ['POST /auth/change-email/confirm', (u, c) =>
          auth(http().post('/auth/change-email/confirm'), u, c).send({ token: 'a'.repeat(43) })],
        ['POST /auth/sign-out-all', (u, c) => auth(http().post('/auth/sign-out-all'), u, c)],
        ['POST /auth/verify-email/resend', (u, c) =>
          auth(http().post('/auth/verify-email/resend'), u, c)],
        ['GET /permissions', (u, c) => auth(http().get('/permissions'), u, c)],
        ['GET /roles', (u, c) => auth(http().get('/roles'), u, c)],
        ['POST /roles', (u, c) =>
          auth(http().post('/roles'), u, c).send({ name: 'Probe', permissions: [] })],
        ['GET /roles/:other', (u, c) => auth(http().get(`/roles/${b.role.id}`), u, c)],
        ['PATCH /roles/:other', (u, c) =>
          auth(http().patch(`/roles/${b.role.id}`), u, c).send({ name: 'Probe' })],
        ['DELETE /roles/:other', (u, c) => auth(http().delete(`/roles/${b.role.id}`), u, c)],
        ['PATCH /roles/:own', (u, c) =>
          auth(http().patch(`/roles/${a.role.id}`), u, c).send({ name: 'Probe' })],
        ['DELETE /roles/:own', (u, c) => auth(http().delete(`/roles/${a.role.id}`), u, c)],
        ['GET /users', (u, c) => auth(http().get('/users'), u, c)],
        ['GET /users/invitations', (u, c) => auth(http().get('/users/invitations'), u, c)],
        ['GET /users?sort&q&after=:other', (u, c) =>
          auth(http().get('/users').query({ sort: '-name', q: 'member', after: b.member.id }), u, c)],
        ['GET /users/invitations?sort&q&after=:other', (u, c) =>
          auth(
            http().get('/users/invitations').query({ sort: 'email', q: 'pending', after: invitationB }),
            u,
            c,
          )],
        ['DELETE /users/invitations/:other', (u, c) =>
          auth(http().delete(`/users/invitations/${invitationB}`), u, c)],
        ['GET /users/:other', (u, c) => auth(http().get(`/users/${b.member.id}`), u, c)],
        ['POST /users', (u, c) =>
          auth(http().post('/users'), u, c).send({ email: 'probe@example.com', roleIds: [] })],
        ['POST /users/invitations/:other/resend', (u, c) =>
          auth(http().post(`/users/invitations/${invitationB}/resend`), u, c)],
        ['PUT /users/:other/roles', (u, c) =>
          auth(http().put(`/users/${b.member.id}/roles`), u, c).send({ roleIds: [] })],
        ['POST /users/:other/deactivate', (u, c) =>
          auth(http().post(`/users/${b.member.id}/deactivate`), u, c)],
        ['POST /users/:other/reactivate', (u, c) =>
          auth(http().post(`/users/${b.member.id}/reactivate`), u, c)],
        ['POST /users/:other/password-reset', (u, c) =>
          auth(http().post(`/users/${b.member.id}/password-reset`), u, c)],
      ];
      const before = await rows();
      const companyB = await company(b.company.id);
      const files = storage.public.keys();

      for (const user of [a.admin, a.member]) {
        for (const [name, probe] of probes) {
          const other = await probe(user, b.company.id);
          const unknown = await probe(user, UNKNOWN_COMPANY);
          expect({ name, status: other.status, body: other.body }).toEqual({
            name,
            status: 403,
            body: NOT_A_MEMBER,
          });
          // Byte-identical: a non-member cannot tell B exists.
          expect(other.text).toBe(unknown.text);
        }
      }

      expect(await rows()).toEqual(before);
      expect(await company(b.company.id)).toEqual(companyB);
      expect(storage.public.keys()).toEqual(files);
      // The tokens still work: sign-out-all and change-password never ran.
      await auth(http().get('/auth/me'), a.admin, a.company.id).expect(200);
      await auth(http().get('/auth/me'), a.member, a.company.id).expect(200);
    });
  });

  describe('PATCH /companies/:id', () => {
    it("never renames the other company, whatever the header", async () => {
      const companyB = await company(b.company.id);
      const patch = (user: SignedUpUser, companyId: string | undefined) =>
        auth(http().patch(`/companies/${b.company.id}`), user, companyId).send({
          name: 'Hijacked',
          slug: 'hijacked',
        });

      // A's Admin with its own company in the header.
      expect((await patch(a.admin, a.company.id).expect(403)).body.code).toBe(
        'company_mismatch',
      );
      // A's Admin naming B, where it is not a member.
      expect((await patch(a.admin, b.company.id).expect(403)).body).toEqual(
        NOT_A_MEMBER,
      );
      expect((await patch(a.admin, undefined).expect(400)).body.code).toBe(
        'company_required',
      );
      // A member of both, without company.edit in B.
      await patch(both, b.company.id).expect(403);
      await patch(both, a.company.id).expect(403);

      expect(await company(b.company.id)).toEqual(companyB);
    });
  });

  // A slug, current or earlier, resolves only for the company's members.
  describe('GET /companies/by-slug/:slug', () => {
    it("answers B's current and earlier slugs to A's users exactly like an unknown slug, whatever the header", async () => {
      for (const user of [a.admin, a.member]) {
        for (const header of [undefined, a.company.id]) {
          const unknown = await auth(http().get('/companies/by-slug/no-such-slug'), user, header)
            .expect(404);
          expect(unknown.body).toEqual({
            statusCode: 404,
            error: 'Not Found',
            message: 'Company not found',
          });
          for (const slug of [b.company.slug, B_EARLIER_SLUG]) {
            const res = await auth(http().get(`/companies/by-slug/${slug}`), user, header)
              .expect(404);
            expect(res.text).toBe(unknown.text);
          }
        }
      }
    });

    it('resolves each company for its own members, a member of both included', async () => {
      const resolved = async (user: SignedUpUser, slug: string) =>
        (await auth(http().get(`/companies/by-slug/${slug}`), user).expect(200)).body;

      expect(await resolved(a.member, a.company.slug)).toEqual({
        id: a.company.id,
        slug: a.company.slug,
        name: a.company.name,
        logoUrl: '',
        redirected: false,
      });
      expect(await resolved(both, B_EARLIER_SLUG)).toMatchObject({
        id: b.company.id,
        slug: b.company.slug,
        redirected: true,
      });
      expect(await resolved(b.member, b.company.slug)).toMatchObject({ id: b.company.id });
    });
  });

  // Only the header's company logo changes.
  describe('PUT and DELETE /companies/:id/logo', () => {
    const logo = async (id: string) =>
      (await db.select({ logo: companies.logo }).from(companies).where(eq(companies.id, id)))[0]
        .logo;

    it("never changes B's logo from A, whatever the header, deleting what was uploaded", async () => {
      const root = await platformAdmin();
      const before = await rows();
      const files = storage.public.keys();
      const logoB = await logo(b.company.id);
      expect(logoB).toMatch(/^logos\//);
      const put = (user: SignedUpUser, header?: string) =>
        auth(http().put(`/companies/${b.company.id}/logo`), user, header).attach('logo', PNG, 'logo.png');
      const remove = (user: SignedUpUser, header?: string) =>
        auth(http().delete(`/companies/${b.company.id}/logo`), user, header);

      for (const user of [a.admin, root]) {
        for (const send of [put, remove]) {
          expect((await send(user, a.company.id).expect(403)).body).toEqual({
            statusCode: 403,
            error: 'Forbidden',
            message: 'X-Company-Id must be the company in the path',
            code: 'company_mismatch',
          });
        }
      }
      for (const send of [put, remove]) {
        expect((await send(a.admin, b.company.id).expect(403)).body).toEqual(NOT_A_MEMBER);
        expect((await send(a.admin).expect(400)).body.code).toBe('company_required');
        // A member of both, without company.edit in either.
        await send(both, b.company.id).expect(403);
        await send(both, a.company.id).expect(403);
      }

      expect(storage.public.keys()).toEqual(files);
      expect(await logo(b.company.id)).toBe(logoB);
      expect(await logo(a.company.id)).toBe('');
      expect(await rows()).toEqual(before);
    });
  });

  // The roles routes only ever see the header's company.
  describe('roles', () => {
    const roleState = async (roleId: string) => ({
      role: (
        await db
          .select({ companyId: roles.companyId, name: roles.name, description: roles.description })
          .from(roles)
          .where(eq(roles.id, roleId))
      )[0],
      permissions: (
        await db
          .select({ permission: rolePermissions.permission })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, roleId))
      ).map((row) => row.permission),
      holders: (
        await db
          .select({ userId: membershipRoles.userId })
          .from(membershipRoles)
          .where(eq(membershipRoles.roleId, roleId))
      ).length,
    });

    it("lists only the header company's roles", async () => {
      const ids = async (user: SignedUpUser, companyId: string) =>
        ((await auth(http().get('/roles'), user, companyId).expect(200)).body as {
          id: string;
        }[]).map((r) => r.id);

      const inA = await ids(a.admin, a.company.id);
      expect(inA).toContain(a.role.id);
      expect(inA).not.toContain(b.role.id);
      expect(await ids(b.admin, b.company.id)).not.toContain(a.role.id);
      // A member of both sees each company's roles with that company's header
      // (role_b grants roles.view in B; role_a has no roles.view in A).
      expect(await ids(both, b.company.id)).toContain(b.role.id);
      await auth(http().get('/roles'), both, a.company.id).expect(403);
    });

    it("answers 404 for B's role ids under A's header, for an Admin of A and the platform admin in A, changing nothing", async () => {
      const root = await platformAdmin();
      const before = await rows();
      const roleB = await roleState(b.role.id);
      const notFound = { statusCode: 404, error: 'Not Found', message: 'Role not found' };

      for (const user of [a.admin, root]) {
        for (const req of [
          () => auth(http().get(`/roles/${b.role.id}`), user, a.company.id),
          () =>
            auth(http().patch(`/roles/${b.role.id}`), user, a.company.id).send({
              name: 'Hijacked',
              permissions: ALL_COMPANY_PERMISSIONS,
            }),
          () => auth(http().delete(`/roles/${b.role.id}`), user, a.company.id),
        ]) {
          expect((await req().expect(404)).body).toEqual(notFound);
        }
      }
      // A role created in A with B's role name stays in A.
      const { body } = await auth(http().post('/roles'), a.admin, a.company.id)
        .send({ name: 'role_b', permissions: [] })
        .expect(201);
      await auth(http().delete(`/roles/${body.id}`), a.admin, a.company.id).expect(204);

      expect(await rows()).toEqual(before);
      expect(await roleState(b.role.id)).toEqual(roleB);
      expect(roleB).toEqual({
        role: { companyId: b.company.id, name: 'role_b', description: '' },
        permissions: ['roles.view'],
        holders: 2,
      });
    });
  });

  // The members routes only ever see the header's company.
  describe('users', () => {
    const memberState = async (companyId: string, userId: string) => ({
      status: await membership(companyId, userId),
      roles: (
        await db
          .select({ roleId: membershipRoles.roleId })
          .from(membershipRoles)
          .where(
            and(eq(membershipRoles.companyId, companyId), eq(membershipRoles.userId, userId)),
          )
      ).map((row) => row.roleId),
    });

    it("lists only the header company's members", async () => {
      const ids = async (user: SignedUpUser, companyId: string) =>
        ((await auth(http().get('/users?limit=100'), user, companyId).expect(200)).body.items as {
          userId: string;
        }[]).map((m) => m.userId);

      const inA = await ids(a.admin, a.company.id);
      expect(inA).toEqual(expect.arrayContaining([a.admin.id, a.member.id, both.id]));
      expect(inA).not.toContain(b.member.id);
      expect(inA).not.toContain(b.admin.id);
      // role_a grants users.view in A; role_b does not in B.
      expect(await ids(both, a.company.id)).not.toContain(b.member.id);
      await auth(http().get('/users'), both, b.company.id).expect(403);
    });

    it("answers B's members under A's header like unknown ids, for A's Admin and the platform admin, changing nothing", async () => {
      const root = await platformAdmin();
      const before = await rows();
      const memberB = await memberState(b.company.id, b.member.id);
      const adminB = await memberState(b.company.id, b.admin.id);
      const sent = mailbox.mails.length;
      const routes = (id: string) => [
        (u: SignedUpUser) => auth(http().get(`/users/${id}`), u, a.company.id),
        (u: SignedUpUser) =>
          auth(http().put(`/users/${id}/roles`), u, a.company.id).send({ roleIds: [] }),
        (u: SignedUpUser) => auth(http().post(`/users/${id}/deactivate`), u, a.company.id),
        (u: SignedUpUser) => auth(http().post(`/users/${id}/reactivate`), u, a.company.id),
        (u: SignedUpUser) => auth(http().post(`/users/${id}/password-reset`), u, a.company.id),
      ];

      for (const user of [a.admin, root]) {
        const unknown = routes('00000000-0000-4000-8000-000000000001');
        for (const id of [b.member.id, b.admin.id]) {
          const probes = routes(id);
          for (const [i, probe] of probes.entries()) {
            const res = await probe(user).expect(404);
            expect(res.text).toBe((await unknown[i](user)).text);
          }
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mailbox.mails).toHaveLength(sent);
      expect(await rows()).toEqual(before);
      expect(await memberState(b.company.id, b.member.id)).toEqual(memberB);
      expect(await memberState(b.company.id, b.admin.id)).toEqual(adminB);
      expect(memberB).toEqual({ status: 'active', roles: [b.role.id] });
    });

    // Pending invitations stay in their company.
    it("lists only the header company's pending invitations", async () => {
      const emails = async (companyId: string, user: SignedUpUser) =>
        ((await auth(http().get('/users/invitations?limit=100'), user, companyId).expect(200)).body
          .items as { email: string }[]).map((i) => i.email);

      expect(await emails(a.company.id, a.admin)).toContain(a.pendingEmail);
      expect(await emails(a.company.id, a.admin)).not.toContain(b.pendingEmail);
      expect(await emails(b.company.id, b.admin)).toContain(b.pendingEmail);
      expect(await emails(b.company.id, b.admin)).not.toContain(a.pendingEmail);
    });

    it("answers B's invitation id under A's header like an unknown id, for A's Admin and the platform admin, changing nothing", async () => {
      const root = await platformAdmin();
      const before = await rows();
      const pendingB = async () =>
        db.select().from(invitations).where(eq(invitations.id, invitationB));
      const rowB = await pendingB();

      const sent = mailbox.mails.length;
      const routes = [
        (id: string) => http().delete(`/users/invitations/${id}`),
        (id: string) => http().post(`/users/invitations/${id}/resend`),
      ];
      for (const user of [a.admin, root]) {
        for (const route of routes) {
          const unknown = await auth(
            route('00000000-0000-4000-8000-000000000001'),
            user,
            a.company.id,
          ).expect(404);
          const other = await auth(route(invitationB), user, a.company.id).expect(404);
          expect(other.text).toBe(unknown.text);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mailbox.mails).toHaveLength(sent);

      expect(await rows()).toEqual(before);
      expect(await pendingB()).toEqual(rowB);
      expect(rowB).toHaveLength(1);
    });

    // Sort, q and after work inside the header company only; B's ids are not a
    // cursor in A, exactly like unknown ids.
    it("keeps sort, q and after of A's lists inside A, for A's Admin and the platform admin", async () => {
      const root = await platformAdmin();
      const before = await rows();
      const UNKNOWN = '00000000-0000-4000-8000-000000000001';
      const list = (path: string, user: SignedUpUser, query: Record<string, string>) =>
        auth(http().get(path).query(query), user, a.company.id);

      for (const user of [a.admin, root]) {
        const members = await list('/users', user, { q: 'member_', sort: '-name', limit: '100' })
          .expect(200);
        expect(members.body.items.map((m: { userId: string }) => m.userId)).toEqual([a.member.id]);
        expect(members.body.total).toBe(1);
        const named = await list('/users', user, { q: b.member.username }).expect(200);
        expect(named.body).toEqual({ items: [], nextCursor: null, total: 0 });

        const pending = await list('/users/invitations', user, { q: 'pending_', sort: 'email' })
          .expect(200);
        expect(pending.body.items.map((i: { email: string }) => i.email)).toEqual([a.pendingEmail]);
        expect(pending.body.total).toBe(1);
        const elsewhere = await list('/users/invitations', user, { q: b.pendingEmail }).expect(200);
        expect(elsewhere.body).toEqual({ items: [], nextCursor: null, total: 0 });

        for (const [path, other] of [
          ['/users', b.member.id],
          ['/users', b.admin.id],
          ['/users/invitations', invitationB],
        ]) {
          for (const sort of [undefined, 'createdAt', '-name', 'email']) {
            const query: Record<string, string> = sort === undefined ? {} : { sort };
            if (path === '/users/invitations' && sort === '-name') continue;
            const unknown = await list(path, user, { ...query, after: UNKNOWN }).expect(400);
            const res = await list(path, user, { ...query, after: other }).expect(400);
            expect(res.body).toEqual({
              statusCode: 400,
              error: 'Bad Request',
              message: '`after` is not an item of this list',
              code: 'invalid_cursor',
            });
            expect(res.text).toBe(unknown.text);
          }
        }

        // A member of both companies is a cursor in A too.
        await list('/users', user, { after: both.id, sort: 'name' }).expect(200);
      }

      expect(await rows()).toEqual(before);
    });

    it("refuses B's role ids when inviting to A or setting roles in A, changing nothing", async () => {
      const before = await rows();
      const memberA = await memberState(a.company.id, a.member.id);
      const INVALID_ROLES = {
        statusCode: 400,
        error: 'Bad Request',
        message: 'Every role must belong to the company',
        code: 'invalid_roles',
      };

      for (const roleIds of [[b.role.id], [a.role.id, b.role.id]]) {
        const invited = await auth(http().post('/users'), a.admin, a.company.id)
          .send({ email: 'cross_http@example.com', roleIds })
          .expect(400);
        expect(invited.body).toEqual(INVALID_ROLES);
        const put = await auth(http().put(`/users/${a.member.id}/roles`), a.admin, a.company.id)
          .send({ roleIds })
          .expect(400);
        expect(put.body).toEqual(INVALID_ROLES);
      }

      expect(await rows()).toEqual(before);
      expect(await memberState(a.company.id, a.member.id)).toEqual(memberA);
      mailbox.assertNotSent({ to: 'cross_http@example.com' });
    });
  });

  describe('platform-only routes', () => {
    it('are refused to company Admins and members, for either company and with either header', async () => {
      const before = await rows();
      const routes = (id: string) => [
        () => http().get('/companies'),
        () => http().get(`/companies/${id}`),
        () => http().post(`/companies/${id}/deactivate`),
        () => http().post(`/companies/${id}/reactivate`),
      ];

      for (const user of [a.admin, a.member, both]) {
        for (const id of [a.company.id, b.company.id]) {
          for (const route of routes(id)) {
            for (const header of [undefined, a.company.id]) {
              const res = await auth(route(), user, header);
              expect(res.status).toBe(403);
              expect(res.body.code).not.toBe('company_inactive');
            }
          }
        }
      }

      expect((await company(a.company.id)).active).toBe(true);
      expect((await company(b.company.id)).active).toBe(true);
      expect(await rows()).toEqual(before);
    });
  });

  describe('invitations', () => {
    it("a token of A joins A only, even when the same email is invited to B", async () => {
      const email = 'invited_twice@example.com';
      await invite(a.company.id, email, a.admin.id, [a.role.id]);
      const tokenA = invitationToken(email);
      await invite(b.company.id, email, b.admin.id, [b.role.id]);
      const tokenB = invitationToken(email);

      const joined = await accept({ token: tokenA, password: PASSWORD }).expect(200);
      expect(joined.body.companyId).toBe(a.company.id);
      const user = { token: joined.body.accessToken } as SignedUpUser;
      const me = await auth(http().get('/auth/me'), user, a.company.id).expect(200);
      expect(me.body.roles).toEqual([a.role]);
      expect(
        (await auth(http().get('/auth/me'), user, b.company.id).expect(403)).body,
      ).toEqual(NOT_A_MEMBER);
      // The account did not exist when B invited it: no membership there.
      expect(await membership(b.company.id, me.body.id)).toBeNull();
      const [pendingB] = await db
        .select({ acceptedAt: invitations.acceptedAt })
        .from(invitations)
        .where(
          and(eq(invitations.companyId, b.company.id), eq(invitations.email, email)),
        );
      expect(pendingB.acceptedAt).toBeNull();

      // A's token is spent; B's own token is what joins B.
      await accept({ token: tokenA }, user).expect(400);
      expect(await membership(b.company.id, me.body.id)).toBeNull();
      await accept({ token: tokenB }, user).expect(200);
      expect(await membership(b.company.id, me.body.id)).toBe('active');
    });

    it("an existing account accepting A's invitation stays invited in B", async () => {
      const user = await signUp('existing_ab');
      await invite(a.company.id, user.email, a.admin.id);
      const tokenA = invitationToken(user.email);
      await invite(b.company.id, user.email, b.admin.id);

      const { body } = await accept({ token: tokenA }, user).expect(200);

      expect(body.companyId).toBe(a.company.id);
      expect(await membership(a.company.id, user.id)).toBe('active');
      expect(await membership(b.company.id, user.id)).toBe('invited');
    });

    it("refuses B's role ids on an invitation to A, creating nothing (InvitationService.invite)", async () => {
      const before = await rows();

      for (const ids of [[b.role.id], [a.role.id, b.role.id]]) {
        await expect(
          invite(a.company.id, 'cross_role@example.com', a.admin.id, ids),
        ).rejects.toMatchObject({
          status: 400,
          response: { code: 'invalid_roles' },
        });
      }

      expect(await rows()).toEqual(before);
    });

    it("grants only A's roles even if B's role id reaches A's invitation row", async () => {
      const email = 'tampered@example.com';
      await invite(a.company.id, email, a.admin.id, [a.role.id]);
      await db
        .update(invitations)
        .set({ roleIds: [a.role.id, b.role.id] })
        .where(
          and(eq(invitations.companyId, a.company.id), eq(invitations.email, email)),
        );

      const { body } = await accept({
        token: invitationToken(email),
        password: PASSWORD,
      }).expect(200);

      const me = await auth(
        http().get('/auth/me'),
        { token: body.accessToken } as SignedUpUser,
        a.company.id,
      ).expect(200);
      expect(me.body.roles).toEqual([a.role]);
      const granted = await db
        .select({ companyId: membershipRoles.companyId, roleId: membershipRoles.roleId })
        .from(membershipRoles)
        .where(eq(membershipRoles.userId, me.body.id));
      expect(granted).toEqual([{ companyId: a.company.id, roleId: a.role.id }]);
    });

    it('keeps each pending invitation in its own company', async () => {
      const pending = await db
        .select({ companyId: invitations.companyId, email: invitations.email })
        .from(invitations)
        .where(eq(invitations.email, a.pendingEmail));
      expect(pending).toEqual([{ companyId: a.company.id, email: a.pendingEmail }]);
      const other = await db
        .select({ companyId: invitations.companyId })
        .from(invitations)
        .where(eq(invitations.email, b.pendingEmail));
      expect(other).toEqual([{ companyId: b.company.id }]);
    });
  });

  // Leaving only ever removes the caller's membership in the header's company.
  describe('POST /companies/:id/leave', () => {
    const MISMATCH = {
      statusCode: 403,
      error: 'Forbidden',
      message: 'X-Company-Id must be the company in the path',
      code: 'company_mismatch',
    };

    const memberState = async (companyId: string, userId: string) => ({
      status: await membership(companyId, userId),
      roles: (
        await db
          .select({ roleId: membershipRoles.roleId })
          .from(membershipRoles)
          .where(
            and(eq(membershipRoles.companyId, companyId), eq(membershipRoles.userId, userId)),
          )
      ).map((row) => row.roleId),
    });

    it("never removes a membership of B from A's side, for A's users and the platform admin, changing nothing", async () => {
      const root = await platformAdmin();
      const before = await rows();
      const states = async () => ({
        bAdmin: await memberState(b.company.id, b.admin.id),
        bMember: await memberState(b.company.id, b.member.id),
        bothInB: await memberState(b.company.id, both.id),
        aAdmin: await memberState(a.company.id, a.admin.id),
        aMember: await memberState(a.company.id, a.member.id),
      });
      const was = await states();
      const leave = (user: SignedUpUser, id: string, header?: string) =>
        auth(http().post(`/companies/${id}/leave`), user, header);

      for (const user of [a.admin, a.member, root]) {
        expect((await leave(user, b.company.id, a.company.id).expect(403)).body).toEqual(MISMATCH);
        // The platform admin passes the header check in any company.
        expect((await leave(user, a.company.id, b.company.id).expect(403)).body).toEqual(
          user === root ? MISMATCH : NOT_A_MEMBER,
        );
        expect((await leave(user, b.company.id, b.company.id).expect(403)).body).toEqual(
          NOT_A_MEMBER,
        );
        expect((await leave(user, b.company.id).expect(400)).body.code).toBe('company_required');
      }
      expect((await leave(both, b.company.id, a.company.id).expect(403)).body).toEqual(MISMATCH);

      expect(await rows()).toEqual(before);
      expect(await states()).toEqual(was);
      expect(was.bothInB).toEqual({ status: 'active', roles: [b.role.id] });
    });

    it('removes only the membership in the company left, keeping the other company untouched', async () => {
      const leaver = await signUp('leaver_ab');
      await invite(a.company.id, leaver.email, a.admin.id, [a.role.id]);
      await accept({ token: invitationToken(leaver.email) }, leaver).expect(200);
      await invite(b.company.id, leaver.email, b.admin.id, [b.role.id]);
      await accept({ token: invitationToken(leaver.email) }, leaver).expect(200);
      const inB = await memberState(b.company.id, leaver.id);
      const before = await rows();

      await auth(http().post(`/companies/${a.company.id}/leave`), leaver, a.company.id).expect(204);

      expect(await memberState(a.company.id, leaver.id)).toEqual({ status: null, roles: [] });
      expect(await memberState(b.company.id, leaver.id)).toEqual(inB);
      expect(inB).toEqual({ status: 'active', roles: [b.role.id] });
      expect(await rows()).toEqual({
        ...before,
        memberships: before.memberships - 1,
        membershipRoles: before.membershipRoles - 1,
      });
      await auth(http().get('/auth/me'), leaver, b.company.id).expect(200);
    });
  });

  // The audit log only ever shows the header company's records.
  describe('audit logs', () => {
    const UNKNOWN = '00000000-0000-4000-8000-000000000001';
    let idsA: string[];
    let idsB: string[];

    const list = (user: SignedUpUser, query: Record<string, string> = {}) =>
      auth(http().get('/audit-logs').query(query), user, a.company.id);

    const seed = async (companyId: string, userId: string) =>
      (
        await db
          .insert(auditLogs)
          .values(
            [1, 2, 3].map((day) => ({
              companyId,
              userId,
              action: 'CREATE_ROLE',
              description: 'Created a role',
              createdAt: new Date(Date.UTC(2025, 0, day)),
            })),
          )
          .returning({ id: auditLogs.id })
      )
        .map((row) => row.id)
        .reverse();

    beforeAll(async () => {
      // Only the rows below, whatever the other blocks recorded.
      await auditSettled(app);
      await db.delete(auditLogs);
      idsA = await seed(a.company.id, a.admin.id);
      idsB = await seed(b.company.id, b.admin.id);
    });

    it("never lists, filters, counts or pages into B's records", async () => {
      const root = await platformAdmin();

      for (const user of [a.admin, root]) {
        const { body } = await list(user, { limit: '100' }).expect(200);
        expect(body.items.map((i: { id: string }) => i.id)).toEqual(idsA);
        expect(body.total).toBe(3);

        const filtered = await list(user, { action: 'CREATE_ROLE' }).expect(200);
        expect(filtered.body.total).toBe(3);
        expect((await list(user, { userId: b.admin.id }).expect(200)).body).toEqual({
          items: [],
          nextCursor: null,
          total: 0,
        });

        const past = await list(user, { after: idsA[2] }).expect(200);
        expect(past.body).toEqual({ items: [], nextCursor: null, total: 3 });
        const unknown = await list(user, { after: UNKNOWN }).expect(400);
        const other = await list(user, { after: idsB[0] }).expect(400);
        expect(other.text).toBe(unknown.text);
        expect(other.body.code).toBe('invalid_cursor');
      }
    });

    it("answers B's header to A's users like an unknown company", async () => {
      for (const path of ['/audit-logs', '/audit-logs/actions']) {
        for (const user of [a.admin, a.member]) {
          for (const company of [b.company.id, UNKNOWN_COMPANY]) {
            const res = await auth(http().get(path), user, company).expect(403);
            expect(res.body).toEqual(NOT_A_MEMBER);
          }
        }
      }
    });
  });

  // Deleting an account removes only its own memberships and never deactivates
  // a company that keeps active members.
  describe('DELETE /auth/me', () => {
    const everyMembership = () =>
      db
        .select()
        .from(memberships)
        .orderBy(memberships.companyId, memberships.userId);

    it("answers B's header to A's users like an unknown company, changing nothing", async () => {
      const before = await rows();
      const was = await everyMembership();

      for (const user of [a.admin, a.member]) {
        expect(
          (
            await auth(http().delete('/auth/me'), user, b.company.id)
              .send({ password: PASSWORD })
              .expect(403)
          ).body,
        ).toEqual(NOT_A_MEMBER);
      }

      expect(await rows()).toEqual(before);
      expect(await everyMembership()).toEqual(was);
    });

    it("removes only the account's memberships in A and B, keeping both companies and their other members", async () => {
      const leaver = await signUp('deleted_ab');
      await invite(a.company.id, leaver.email, a.admin.id, [a.role.id]);
      await accept({ token: invitationToken(leaver.email) }, leaver).expect(200);
      await invite(b.company.id, leaver.email, b.admin.id, [b.role.id]);
      await accept({ token: invitationToken(leaver.email) }, leaver).expect(200);
      const others = (await everyMembership()).filter((m) => m.userId !== leaver.id);
      const companyA = await company(a.company.id);
      const companyB = await company(b.company.id);
      const before = await rows();

      await auth(http().delete('/auth/me'), leaver).send({ password: PASSWORD }).expect(204);

      expect(await everyMembership()).toEqual(others);
      expect(await company(a.company.id)).toEqual(companyA);
      expect(await company(b.company.id)).toEqual(companyB);
      // Its personal company had no other member: deactivated, still there.
      expect(await rows()).toEqual({
        ...before,
        memberships: before.memberships - 3,
        membershipRoles: before.membershipRoles - 3,
      });
      await auth(http().get('/auth/me'), both, b.company.id).expect(200);
      await auth(http().get('/auth/me'), a.member, a.company.id).expect(200);
    });
  });
});
