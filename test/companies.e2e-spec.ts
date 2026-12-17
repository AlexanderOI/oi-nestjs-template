import type { INestApplication } from '@nestjs/common';
import { asc, count, desc, eq, ilike, type SQL, sql } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { companies, membershipRoles, memberships, roles } from '#/schema';
import { CompanyService } from '#/modules/company/company.service';
import { EnvironmentVariables } from '#/platform/config/env.validation';
import { e2eHelpers, type TestApp } from './support/e2e-helpers.js';
import { walkPages } from './support/pagination.js';
import { createTestApp } from './support/test-app.js';

// The default MAX_COMPANIES_PER_USER: the e2e environment does not set it.
const MAX_COMPANIES = new EnvironmentVariables().MAX_COMPANIES_PER_USER;

// companies S5 (sign-up company), S6 (create companies) and S7 (manage).
describe('Companies (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let close: () => Promise<void>;
  const { http, signUp, makePlatformAdmin, platformAdmin, rows } = e2eHelpers(() => ({
    app,
    db,
  }));

  beforeAll(async () => {
    ({ app, db, close } = await createTestApp());
  });

  afterAll(() => close());

  const myCompanies = (token: string) =>
    http().get('/companies/mine').set('Authorization', `Bearer ${token}`);

  const createCompany = (token: string, body: object) =>
    http()
      .post('/companies')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  // Every company id in the order GET /companies promises for `sort`: the
  // field (the name ignoring case), then the id, both in its direction.
  const companyIds = async (sort: string, where?: SQL) => {
    const by = sort.startsWith('-') ? desc : asc;
    const key =
      sort.replace('-', '') === 'name'
        ? sql`lower(${companies.name})`
        : companies.createdAt;
    return (
      await db
        .select({ id: companies.id })
        .from(companies)
        .where(where)
        .orderBy(by(key), by(companies.id))
    ).map((c) => c.id);
  };

  describe('S5: sign-up creates a personal company', () => {
    it('creates the company, its system Admin role and an active Admin membership', async () => {
      const ana = await signUp('ana_co');

      const [company] = await db
        .select()
        .from(companies)
        .where(eq(companies.createdBy, ana.id));
      expect(company).toMatchObject({
        name: 'ana_co',
        slug: 'ana-co',
        active: true,
        createdBy: ana.id,
      });
      const companyRoles = await db
        .select()
        .from(roles)
        .where(eq(roles.companyId, company.id));
      expect(companyRoles).toEqual([
        expect.objectContaining({ name: 'Admin', isSystem: true }),
      ]);
      const [membership] = await db
        .select()
        .from(memberships)
        .where(eq(memberships.userId, ana.id));
      expect(membership).toMatchObject({
        companyId: company.id,
        status: 'active',
      });

      const { body } = await myCompanies(ana.token).expect(200);
      expect(body).toEqual([
        {
          id: company.id,
          name: 'ana_co',
          slug: 'ana-co',
          logoUrl: '',
          roles: ['Admin'],
          isAdmin: true,
        },
      ]);

      const me = await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${ana.token}`)
        .set('X-Company-Id', company.id)
        .expect(200);
      expect(me.body.roles).toEqual([
        { id: companyRoles[0].id, name: 'Admin' },
      ]);
    });

    it('suffixes the slug with -2, -3… when it is taken', async () => {
      await db
        .insert(companies)
        .values({ name: 'taken', slug: 'bob-co' })
        .returning();
      const first = await signUp('bob_co');
      await db.insert(companies).values({ name: 'taken', slug: 'cat-co' });
      await db.insert(companies).values({ name: 'taken', slug: 'cat-co-2' });
      const second = await signUp('cat_co');

      const slugOf = async (userId: string) =>
        (
          await db
            .select({ slug: companies.slug })
            .from(companies)
            .where(eq(companies.createdBy, userId))
        )[0].slug;
      expect(await slugOf(first.id)).toBe('bob-co-2');
      expect(await slugOf(second.id)).toBe('cat-co-3');
    });

    it('is atomic: a failure creating the company leaves no user behind', async () => {
      const before = await rows();
      const spy = vi
        .spyOn(app.get(CompanyService), 'createPersonal')
        .mockRejectedValueOnce(new Error('boom'));

      try {
        const { body } = await http()
          .post('/auth/sign-up')
          .send({
            email: 'atomic_user@example.com',
            username: 'atomic_user',
            name: 'Atomic',
            password: 'secret-123',
          })
          .expect(500);
        expect(body).toEqual({
          statusCode: 500,
          error: 'Internal Server Error',
          message: 'Internal server error',
        });
      } finally {
        spy.mockRestore();
      }

      expect(await rows()).toEqual(before);
      // The same sign-up works once nothing fails.
      await signUp('atomic_user');
    });

    it('creates nothing when sign-up is refused', async () => {
      await signUp('dup_user');
      const before = await rows();

      await http()
        .post('/auth/sign-up')
        .send({
          email: 'dup_user@example.com',
          username: 'other_name',
          name: 'x',
          password: 'secret-123',
        })
        .expect(409);
      await http()
        .post('/auth/sign-up')
        .send({ email: 'bad', username: 'x', name: 'x', password: 'short' })
        .expect(400);

      expect(await rows()).toEqual(before);
    });

    it('keeps the company name when the username changes afterwards', async () => {
      const dan = await signUp('dan_co');
      await http()
        .patch('/auth/me')
        .set('Authorization', `Bearer ${dan.token}`)
        .send({ username: 'dan_renamed' })
        .expect(200);

      const { body } = await myCompanies(dan.token).expect(200);
      expect(body).toEqual([
        expect.objectContaining({ name: 'dan_co', slug: 'dan-co' }),
      ]);
    });
  });

  describe('S6: POST /companies', () => {
    it('creates a company with its Admin role and makes the caller its Admin', async () => {
      const eve = await signUp();

      const { body } = await createCompany(eve.token, {
        name: 'Eve Shop',
      }).expect(201);

      expect(body).toEqual({
        id: expect.any(String),
        name: 'Eve Shop',
        slug: 'eve-shop',
        active: true,
        createdAt: expect.any(String),
        logoUrl: '',
      });
      const list = await myCompanies(eve.token).expect(200);
      expect(list.body).toContainEqual({
        id: body.id,
        name: 'Eve Shop',
        slug: 'eve-shop',
        logoUrl: '',
        roles: ['Admin'],
        isAdmin: true,
      });
    });

    it('takes an explicit slug and answers 409 slug_taken when it is used, creating nothing', async () => {
      const user = await signUp();
      await createCompany(user.token, { name: 'One', slug: 'acme' }).expect(
        201,
      );
      const before = await rows();

      const { body } = await createCompany(user.token, {
        name: 'Two',
        slug: 'acme',
      }).expect(409);

      expect(body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'This slug is already taken',
        code: 'slug_taken',
      });
      expect(await rows()).toEqual(before);
    });

    it('suffixes a slug derived from the name when it is taken', async () => {
      const user = await signUp();
      await createCompany(user.token, { name: 'Derived Co' }).expect(201);
      const { body } = await createCompany(user.token, {
        name: 'Derived  Co!',
      }).expect(201);
      expect(body.slug).toBe('derived-co-2');
    });

    it.each([
      ['a missing name', { name: undefined }],
      ['an empty name', { name: '  ' }],
      ['an uppercase slug', { slug: 'Acme' }],
      ['a slug with underscores', { slug: 'ac_me' }],
      ['a short slug', { slug: 'ab' }],
      ['a slug of 51 characters', { slug: 'a'.repeat(51) }],
      ['a slug starting with a hyphen', { slug: '-acme' }],
      ['an invalid adminEmail', { adminEmail: 'nope' }],
    ])('rejects %s with 400, creating nothing', async (_case, override) => {
      const user = await signUp();
      const before = await rows();

      await createCompany(user.token, { name: 'Valid', ...override }).expect(
        400,
      );

      expect(await rows()).toEqual(before);
    });

    it('answers 401 without a token and needs no X-Company-Id', async () => {
      await http().post('/companies').send({ name: 'x' }).expect(401);
    });

    it('counts the personal company and refuses one past MAX_COMPANIES_PER_USER with 403 company_limit_reached', async () => {
      const user = await signUp();
      // The personal company is the first.
      for (let i = 1; i < MAX_COMPANIES; i++) {
        await createCompany(user.token, { name: `Limit ${user.username} ${i}` })
          .expect(201);
      }
      const before = await rows();

      const { body } = await createCompany(user.token, {
        name: 'One too many',
      }).expect(403);

      expect(body).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        message: 'You have reached the limit of companies you can create',
        code: 'company_limit_reached',
      });
      expect(await rows()).toEqual(before);
    });

    it('does not exceed the limit with concurrent creates', async () => {
      const user = await signUp();
      // The personal company plus these leave room for exactly one more.
      for (let i = 1; i <= MAX_COMPANIES - 2; i++) {
        await createCompany(user.token, { name: `Race ${user.username} ${i}` })
          .expect(201);
      }

      const results = await Promise.all(
        [1, 2, 3, 4].map((i) =>
          createCompany(user.token, { name: `Race extra ${i}` }),
        ),
      );

      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 403, 403, 403,
      ]);
      const [{ n }] = await db
        .select({ n: count() })
        .from(companies)
        .where(eq(companies.createdBy, user.id));
      expect(n).toBe(MAX_COMPANIES);
    });

    it('lets the platform admin create past the limit', async () => {
      const admin = await signUp();
      await makePlatformAdmin(admin.id);
      for (let i = 1; i <= MAX_COMPANIES + 1; i++) {
        await createCompany(admin.token, {
          name: `Platform ${admin.username} ${i}`,
        }).expect(201);
      }
    });

    // adminEmail: null is the same as leaving it out, for everyone.
    it('treats adminEmail: null as absent for the platform admin: it becomes the Admin, no invitation', async () => {
      const admin = await signUp();
      await makePlatformAdmin(admin.id);
      const before = await rows();

      const { body } = await createCompany(admin.token, {
        name: `Null admin ${admin.username}`,
        adminEmail: null,
      }).expect(201);

      const list = await myCompanies(admin.token).expect(200);
      expect(list.body).toContainEqual(
        expect.objectContaining({ id: body.id, isAdmin: true }),
      );
      expect(await rows()).toEqual({
        ...before,
        companies: before.companies + 1,
        companySlugs: before.companySlugs + 1,
        roles: before.roles + 1,
        memberships: before.memberships + 1,
        membershipRoles: before.membershipRoles + 1,
      });
    });

    it('treats adminEmail: null as absent for any other user too', async () => {
      const user = await signUp();

      const { body } = await createCompany(user.token, {
        name: `Null admin ${user.username}`,
        adminEmail: null,
      }).expect(201);

      const list = await myCompanies(user.token).expect(200);
      expect(list.body).toContainEqual(
        expect.objectContaining({ id: body.id, isAdmin: true }),
      );
    });

    it('rejects an empty adminEmail with 400 for everyone, creating nothing', async () => {
      const admin = await signUp();
      await makePlatformAdmin(admin.id);
      const user = await signUp();
      const before = await rows();

      for (const token of [admin.token, user.token]) {
        const { body } = await createCompany(token, {
          name: 'Empty admin',
          adminEmail: '',
        }).expect(400);
        expect(body.message).toEqual(['adminEmail must be an email']);
      }

      expect(await rows()).toEqual(before);
    });

    it('refuses adminEmail from a user who is not the platform admin, creating nothing', async () => {
      const user = await signUp();
      const before = await rows();

      const { body } = await createCompany(user.token, {
        name: 'For someone',
        adminEmail: 'someone@example.com',
      }).expect(403);

      expect(body).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Only the platform admin can create a company for someone else',
        code: 'platform_admin_required',
      });
      expect(await rows()).toEqual(before);
    });
  });

  // GET /companies/mine is declared before /companies/:id, so 'mine' is never
  // parsed as an id; the old /me/companies route is gone.
  describe('GET /companies/mine', () => {
    it('lists the caller\'s companies without X-Company-Id and keeps /companies/:id for ids', async () => {
      const user = await signUp('mine_route');
      const mine = await myCompanies(user.token).expect(200);
      expect(mine.body).toHaveLength(1);
      const companyId = (mine.body as { id: string }[])[0].id;

      const noToken = await http().get('/companies/mine').expect(401);
      expect(noToken.body.code).toBe('missing_credentials');
      await http()
        .get('/me/companies')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(404);

      const admin = await platformAdmin();
      const one = await http()
        .get(`/companies/${companyId}`)
        .set('Authorization', `Bearer ${admin.token}`)
        .expect(200);
      expect(one.body.id).toBe(companyId);
      await http()
        .get('/companies/not-a-uuid')
        .set('Authorization', `Bearer ${admin.token}`)
        .expect(400);
    });
  });

  describe('S7: manage a company', () => {
    const patch = (token: string, id: string, companyId: string | null, body: object) => {
      let req = http()
        .patch(`/companies/${id}`)
        .set('Authorization', `Bearer ${token}`);
      if (companyId) req = req.set('X-Company-Id', companyId);
      return req.send(body);
    };

    const personalCompany = async (token: string) =>
      (await myCompanies(token).expect(200)).body[0].id as string;

    it('lets the company Admin rename it, and only in its own company', async () => {
      const owner = await signUp();
      const other = await signUp();
      const mine = await personalCompany(owner.token);
      const theirs = await personalCompany(other.token);

      const { body } = await patch(owner.token, mine, mine, {
        name: 'Renamed',
        slug: 'renamed-co',
      }).expect(200);
      expect(body).toMatchObject({ id: mine, name: 'Renamed', slug: 'renamed-co' });

      // Not a member of the other company.
      const denied = await patch(owner.token, theirs, theirs, {
        name: 'Hijack',
      }).expect(403);
      expect(denied.body.code).toBe('not_a_member');
      // Its own company in the header, another in the path.
      const mismatch = await patch(owner.token, theirs, mine, {
        name: 'Hijack',
      }).expect(403);
      expect(mismatch.body).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        message: 'X-Company-Id must be the company in the path',
        code: 'company_mismatch',
      });
      const missing = await patch(owner.token, mine, null, {
        name: 'x',
      }).expect(400);
      expect(missing.body.code).toBe('company_required');

      const [row] = await db
        .select({ name: companies.name })
        .from(companies)
        .where(eq(companies.id, theirs));
      expect(row.name).toBe(other.username);
    });

    it('lets the platform admin rename a company it is not a member of', async () => {
      const admin = await signUp();
      await makePlatformAdmin(admin.id);
      const owner = await signUp();
      const companyId = await personalCompany(owner.token);

      const { body } = await patch(admin.token, companyId, companyId, {
        name: 'Renamed by platform',
      }).expect(200);

      expect(body).toMatchObject({ id: companyId, name: 'Renamed by platform' });
      const [membership] = await db
        .select()
        .from(memberships)
        .where(eq(memberships.userId, admin.id));
      // Only its own personal company: renaming does not make it a member.
      expect(membership.companyId).not.toBe(companyId);
    });

    it('answers 403 to a member without company.edit', async () => {
      const owner = await signUp();
      const member = await signUp();
      const companyId = await personalCompany(owner.token);
      await db
        .insert(memberships)
        .values({ companyId, userId: member.id, status: 'active' });

      await patch(member.token, companyId, companyId, { name: 'No' }).expect(
        403,
      );
    });

    it('answers 409 slug_taken on a rename to a used slug', async () => {
      const a = await signUp();
      const b = await signUp();
      const companyA = await personalCompany(a.token);
      const bCompanies = (await myCompanies(b.token).expect(200)).body;

      const { body } = await patch(a.token, companyA, companyA, {
        slug: bCompanies[0].slug,
      }).expect(409);
      expect(body.code).toBe('slug_taken');
    });

    it('lets the platform admin jump to a page with `page`, and gives the total either way', async () => {
      const admin = await signUp();
      await makePlatformAdmin(admin.id);
      await signUp();
      await signUp();
      const auth = (req: request.Test) =>
        req.set('Authorization', `Bearer ${admin.token}`);
      const byId = await companyIds('-createdAt');

      const second = await auth(http().get('/companies?limit=2&page=2')).expect(
        200,
      );
      expect(second.body.items.map((c: { id: string }) => c.id)).toEqual(
        byId.slice(2, 4),
      );
      expect(second.body.total).toBe(byId.length);
      expect(second.body.nextCursor).toBe(
        byId.length > 4 ? byId[3] : null,
      );

      const first = await auth(http().get('/companies?limit=2&page=1')).expect(
        200,
      );
      expect(first.body.items.map((c: { id: string }) => c.id)).toEqual(
        byId.slice(0, 2),
      );

      const past = await auth(
        http().get(`/companies?limit=2&page=${byId.length + 1}`),
      ).expect(200);
      expect(past.body).toEqual({
        items: [],
        nextCursor: null,
        total: byId.length,
      });

      const cursor = await auth(http().get('/companies?limit=2')).expect(200);
      expect(cursor.body.total).toBe(byId.length);
    });

    it('rejects `page` together with `after`, and an invalid `page`', async () => {
      const admin = await signUp();
      await makePlatformAdmin(admin.id);
      const auth = (req: request.Test) =>
        req.set('Authorization', `Bearer ${admin.token}`);

      const both = await auth(
        http().get(
          '/companies?page=2&after=00000000-0000-4000-8000-000000000000',
        ),
      ).expect(400);
      expect(both.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Send either `page` or `after`, not both',
        code: 'pagination_conflict',
      });

      for (const page of ['0', '-1', '1.5', 'abc']) {
        await auth(http().get(`/companies?page=${page}`)).expect(400);
      }
    });

    it('lets the platform admin list, read, deactivate and reactivate companies', async () => {
      const admin = await signUp();
      await makePlatformAdmin(admin.id);
      const owner = await signUp();
      const companyId = await personalCompany(owner.token);
      const auth = (req: request.Test) =>
        req.set('Authorization', `Bearer ${admin.token}`);

      // The documented contract: newest first, `nextCursor` is the id of the
      // page's last item and `after` resumes right after it.
      const byId = await companyIds('-createdAt');
      const page = await auth(http().get('/companies?limit=2')).expect(200);
      expect(page.body.items.map((c: { id: string }) => c.id)).toEqual(
        byId.slice(0, 2),
      );
      expect(page.body.nextCursor).toBe(byId[1]);
      const next = await auth(
        http().get(`/companies?limit=2&after=${page.body.nextCursor}`),
      ).expect(200);
      expect(next.body.items.map((c: { id: string }) => c.id)).toEqual(
        byId.slice(2, 4),
      );

      const all: string[] = [];
      let after: string | null = null;
      do {
        const res: request.Response = await auth(
          http().get(`/companies?limit=100${after ? `&after=${after}` : ''}`),
        ).expect(200);
        const body = res.body as {
          items: { id: string }[];
          nextCursor: string | null;
        };
        all.push(...body.items.map((c) => c.id));
        after = body.nextCursor;
      } while (after);
      expect(all).toEqual(byId);
      expect(all).toContain(companyId);

      const one = await auth(http().get(`/companies/${companyId}`)).expect(200);
      expect(one.body).toMatchObject({ id: companyId, active: true });
      await auth(
        http().get('/companies/00000000-0000-4000-8000-000000000000'),
      ).expect(404);

      // Access works, then deactivation cuts it at once.
      await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${owner.token}`)
        .set('X-Company-Id', companyId)
        .expect(200);
      const off = await auth(
        http().post(`/companies/${companyId}/deactivate`),
      ).expect(200);
      expect(off.body.active).toBe(false);
      const cut = await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${owner.token}`)
        .set('X-Company-Id', companyId)
        .expect(403);
      expect(cut.body.code).toBe('company_inactive');
      expect((await myCompanies(owner.token).expect(200)).body).toEqual([]);

      const on = await auth(
        http().post(`/companies/${companyId}/reactivate`),
      ).expect(200);
      expect(on.body.active).toBe(true);
      await http()
        .get('/auth/me')
        .set('Authorization', `Bearer ${owner.token}`)
        .set('X-Company-Id', companyId)
        .expect(200);
    });

    it('refuses the platform routes to a company Admin', async () => {
      const owner = await signUp();
      const companyId = await personalCompany(owner.token);
      const auth = (req: request.Test) =>
        req.set('Authorization', `Bearer ${owner.token}`);

      await auth(http().get('/companies')).expect(403);
      await auth(http().get(`/companies/${companyId}`)).expect(403);
      await auth(http().post(`/companies/${companyId}/deactivate`)).expect(403);
      await auth(http().post(`/companies/${companyId}/reactivate`)).expect(403);
      const [row] = await db
        .select({ active: companies.active })
        .from(companies)
        .where(eq(companies.id, companyId));
      expect(row.active).toBe(true);
    });

    it('lists only active memberships in active companies, with role names', async () => {
      const user = await signUp();
      const owner = await signUp();
      const invitedTo = await personalCompany(owner.token);
      await db
        .insert(memberships)
        .values({ companyId: invitedTo, userId: user.id, status: 'invited' });

      const { body } = await myCompanies(user.token).expect(200);
      expect(body.map((c: { id: string }) => c.id)).not.toContain(invitedTo);
      expect(body).toHaveLength(1);
    });

    it('lists the role names of a member without the Admin role, and skips a disabled membership', async () => {
      const user = await signUp();
      const owner = await signUp();
      const other = await signUp();
      const joined = await personalCompany(owner.token);
      const disabled = await personalCompany(other.token);
      const [viewer] = await db
        .insert(roles)
        .values({ companyId: joined, name: 'viewer' })
        .returning({ id: roles.id });
      await db
        .insert(memberships)
        .values({ companyId: joined, userId: user.id, status: 'active' });
      await db
        .insert(membershipRoles)
        .values({ companyId: joined, userId: user.id, roleId: viewer.id });
      await db
        .insert(memberships)
        .values({ companyId: disabled, userId: user.id, status: 'disabled' });

      const { body } = await myCompanies(user.token).expect(200);

      expect(body).toContainEqual({
        id: joined,
        name: owner.username,
        slug: expect.any(String),
        logoUrl: '',
        roles: ['viewer'],
        isAdmin: false,
      });
      expect(body.map((c: { id: string }) => c.id)).not.toContain(disabled);
      expect(body).toHaveLength(2);
    });
  });

  // frontend-readiness S4 (T5): newest first by default, `sort` by createdAt
  // or name, `q` by name; `after` stays the id of the last item.
  describe('S4: GET /companies sort and search', () => {
    let admin: Awaited<ReturnType<typeof signUp>>;
    const list = (query: Record<string, string | number>) =>
      http()
        .get('/companies')
        .query(query)
        .set('Authorization', `Bearer ${admin.token}`);

    beforeAll(async () => {
      admin = await platformAdmin();
      for (const name of ['Zeta Sort', 'alpha sort', 'Alpha Sort', 'Mid_Sort 50%']) {
        await createCompany(admin.token, { name }).expect(201);
      }
    });

    it('lists newest first by default, the last company created on top', async () => {
      const { body } = await createCompany(admin.token, { name: 'Newest Sort' }).expect(201);

      const first = await list({ limit: 2 }).expect(200);

      expect(first.body.items[0]).toEqual({
        id: body.id,
        name: 'Newest Sort',
        slug: body.slug,
        active: true,
        createdAt: body.createdAt,
        logoUrl: '',
      });
      const expected = await companyIds('-createdAt');
      expect(first.body.items.map((c: { id: string }) => c.id)).toEqual(expected.slice(0, 2));
      expect(first.body.nextCursor).toBe(expected[1]);
      expect(first.body.total).toBe(expected.length);
      expect((await list({ limit: 100, sort: '-createdAt' }).expect(200)).body).toEqual(
        (await list({ limit: 100 }).expect(200)).body,
      );
    });

    it.each(['createdAt', '-createdAt', 'name', '-name'])(
      'orders by sort=%s and walks every page by cursor without repeating or skipping',
      async (sort) => {
        const expected = await companyIds(sort);

        const walked = await walkPages<{ id: string }>(
          (after) => list({ limit: 3, sort, ...(after ? { after } : {}) }),
          (c) => c.id,
        );

        expect(walked.ids).toEqual(expected);
        expect(new Set(walked.ids).size).toBe(expected.length);
        expect(walked.pages).toBe(Math.ceil(expected.length / 3));
        expect(new Set(walked.totals)).toEqual(new Set([expected.length]));
      },
    );

    it('jumps to a page with `page` in the sorted order', async () => {
      const expected = await companyIds('-name');

      const { body } = await list({ limit: 3, page: 2, sort: '-name' }).expect(200);

      expect(body.items.map((c: { id: string }) => c.id)).toEqual(expected.slice(3, 6));
      expect(body.nextCursor).toBe(expected[5]);
      expect(body.total).toBe(expected.length);
    });

    it('searches the name ignoring case, with the total of the matches', async () => {
      const alphas = await companyIds('name', ilike(companies.name, 'alpha sort'));
      expect(alphas).toHaveLength(2);

      const found = await list({ q: '  ALPHA sort ', sort: 'name' }).expect(200);
      expect(found.body).toMatchObject({ nextCursor: null, total: 2 });
      expect(found.body.items.map((c: { id: string }) => c.id)).toEqual(alphas);

      const sorts = await companyIds('-name', ilike(companies.name, '%sort%'));
      const walked = await walkPages<{ id: string }>(
        (after) => list({ q: 'Sort', sort: '-name', limit: 2, ...(after ? { after } : {}) }),
        (c) => c.id,
      );
      expect(walked.ids).toEqual(sorts);
      expect(new Set(walked.totals)).toEqual(new Set([sorts.length]));

      // LIKE wildcards are literal.
      const literal = await list({ q: '_sort 50%' }).expect(200);
      expect(literal.body.items.map((c: { name: string }) => c.name)).toEqual(['Mid_Sort 50%']);
      expect((await list({ q: '%' }).expect(200)).body.items).toHaveLength(1);
      expect((await list({ q: 'no such company' }).expect(200)).body).toEqual({
        items: [],
        nextCursor: null,
        total: 0,
      });
      expect((await list({ q: '   ', limit: 1 }).expect(200)).body.total).toBe(
        (await companyIds('createdAt')).length,
      );
    });

    it('rejects a field it does not sort by, and a q over 100 characters', async () => {
      for (const sort of ['email', 'slug', '+name', 'name,-createdAt']) {
        const { body } = await list({ sort }).expect(400);
        expect(body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: [
            'sort must be one of the following values: createdAt, -createdAt, name, -name',
          ],
        });
      }

      const long = await list({ q: 'a'.repeat(101) }).expect(400);
      expect(long.body.message).toEqual(['q must be shorter than or equal to 100 characters']);
    });

    it('answers 400 invalid_cursor for an `after` that is no company', async () => {
      const INVALID_CURSOR = {
        statusCode: 400,
        error: 'Bad Request',
        message: '`after` is not an item of this list',
        code: 'invalid_cursor',
      };

      for (const after of ['00000000-0000-4000-8000-000000000000', admin.id]) {
        const { body } = await list({ after, sort: 'name' }).expect(400);
        expect(body).toEqual(INVALID_CURSOR);
      }

      const both = await list({ after: admin.id, page: 2 }).expect(400);
      expect(both.body.code).toBe('pagination_conflict');
    });

    it('keeps the indexes the default order reads', async () => {
      const { rows: indexes } = await db.execute<{ indexdef: string }>(
        sql`select indexdef from pg_indexes where indexname in ('companies_created_at_id_idx', 'memberships_company_id_created_at_user_id_idx', 'invitations_company_id_created_at_id_idx') order by indexname`,
      );

      expect(indexes.map((index) => index.indexdef)).toEqual([
        expect.stringContaining('ON public.companies USING btree (created_at, id)'),
        expect.stringContaining('ON public.invitations USING btree (company_id, created_at, id)'),
        expect.stringContaining(
          'ON public.memberships USING btree (company_id, created_at, user_id)',
        ),
      ]);
    });
  });
});
