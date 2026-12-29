import type { INestApplication } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { companies, companySlugs, memberships } from '#/schema';
import {
  e2eHelpers,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

// frontend-readiness T7b (S6, L24): a slug used once stays reserved for its
// company; GET /companies/by-slug/:slug resolves current and earlier slugs for
// the company's members only.
describe('Company slugs (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  const SLUG_TAKEN = {
    statusCode: 409,
    error: 'Conflict',
    message: 'This slug is already taken',
    code: 'slug_taken',
  };
  const NOT_FOUND = {
    statusCode: 404,
    error: 'Not Found',
    message: 'Company not found',
  };

  beforeAll(async () => {
    ({ app, db, close } = await createTestApp());
  });

  afterAll(() => close());

  const auth = (req: request.Test, user: SignedUpUser, companyId?: string) => {
    req.set('Authorization', `Bearer ${user.token}`);
    return companyId ? req.set('X-Company-Id', companyId) : req;
  };

  const create = (user: SignedUpUser, body: object) =>
    auth(http().post('/companies'), user).send(body);

  const rename = (user: SignedUpUser, companyId: string, body: object) =>
    auth(http().patch(`/companies/${companyId}`), user, companyId).send(body);

  const bySlug = (user: SignedUpUser | null, slug: string) => {
    const req = http().get(`/companies/by-slug/${slug}`);
    return user ? auth(req, user) : req;
  };

  const slugsOf = async (companyId: string) =>
    (
      await db
        .select({ slug: companySlugs.slug })
        .from(companySlugs)
        .where(eq(companySlugs.companyId, companyId))
        .orderBy(asc(companySlugs.slug))
    ).map((row) => row.slug);

  const stored = async (companyId: string) =>
    (
      await db
        .select({ name: companies.name, slug: companies.slug })
        .from(companies)
        .where(eq(companies.id, companyId))
    )[0];

  // A company created through POST /companies, then renamed from `from` to `to`.
  const renamed = async (from: string, to: string) => {
    const owner = await signUp();
    const { body } = await create(owner, { name: `Co ${from}`, slug: from }).expect(201);
    await rename(owner, body.id, { slug: to }).expect(200);
    return { owner, id: body.id as string };
  };

  describe('PATCH /companies/:id keeps the previous slug', () => {
    it('stores the previous slug for the company and answers only the current one', async () => {
      const owner = await signUp();
      const { body: created } = await create(owner, { name: 'Hist One', slug: 'hist-one' })
        .expect(201);
      expect(await slugsOf(created.id)).toEqual(['hist-one']);
      const before = await rows();

      const { body } = await rename(owner, created.id, { slug: 'hist-one-new' }).expect(200);

      expect(body).toEqual({
        id: created.id,
        name: 'Hist One',
        slug: 'hist-one-new',
        active: true,
        createdAt: created.createdAt,
        logoUrl: '',
      });
      expect(await slugsOf(created.id)).toEqual(['hist-one', 'hist-one-new']);
      expect(await rows()).toEqual({ ...before, companySlugs: before.companySlugs + 1 });
    });

    it('reserves every slug a company had: another company can neither create with it nor rename to it', async () => {
      const { id } = await renamed('hist-two', 'hist-two-new');
      const other = await signUp();
      const { body: theirs } = await create(other, { name: 'Other', slug: 'other-two' })
        .expect(201);
      const before = await rows();

      for (const slug of ['hist-two', 'hist-two-new']) {
        const created = await create(other, { name: 'Taker', slug }).expect(409);
        expect(created.body).toEqual(SLUG_TAKEN);
        const moved = await rename(other, theirs.id, { slug }).expect(409);
        expect(moved.body).toEqual(SLUG_TAKEN);
      }

      expect(await rows()).toEqual(before);
      expect(await stored(theirs.id)).toEqual({ name: 'Other', slug: 'other-two' });
      expect(await slugsOf(theirs.id)).toEqual(['other-two']);
      expect(await slugsOf(id)).toEqual(['hist-two', 'hist-two-new']);
    });

    it('changes nothing when the rename is refused, the name included', async () => {
      await renamed('hist-three', 'hist-three-new');
      const other = await signUp();
      const { body: theirs } = await create(other, { name: 'Keep', slug: 'keep-three' })
        .expect(201);
      const before = await rows();

      await rename(other, theirs.id, { name: 'Changed', slug: 'hist-three' }).expect(409);

      expect(await rows()).toEqual(before);
      expect(await stored(theirs.id)).toEqual({ name: 'Keep', slug: 'keep-three' });
    });

    it('lets the company go back to one of its own earlier slugs', async () => {
      const { owner, id } = await renamed('hist-four', 'hist-four-new');
      const before = await rows();

      const { body } = await rename(owner, id, { slug: 'hist-four' }).expect(200);

      expect(body.slug).toBe('hist-four');
      expect(await stored(id)).toEqual({ name: 'Co hist-four', slug: 'hist-four' });
      expect(await slugsOf(id)).toEqual(['hist-four', 'hist-four-new']);
      expect(await rows()).toEqual(before);
      const other = await signUp();
      expect((await create(other, { name: 'x', slug: 'hist-four-new' }).expect(409)).body)
        .toEqual(SLUG_TAKEN);
    });

    it('keeps the slug when renamed to its current one or only the name changes', async () => {
      const owner = await signUp();
      const { body: created } = await create(owner, { name: 'Same', slug: 'hist-same' })
        .expect(201);
      const before = await rows();

      await rename(owner, created.id, { slug: 'hist-same' }).expect(200);
      const { body } = await rename(owner, created.id, { name: 'Same Renamed' }).expect(200);

      expect(body).toMatchObject({ name: 'Same Renamed', slug: 'hist-same' });
      expect(await slugsOf(created.id)).toEqual(['hist-same']);
      expect(await rows()).toEqual(before);
    });

    it('lets only one of two companies take the same free slug at once', async () => {
      const first = await signUp();
      const second = await signUp();
      const { body: one } = await create(first, { name: 'Race one', slug: 'race-one' })
        .expect(201);
      const { body: two } = await create(second, { name: 'Race two', slug: 'race-two' })
        .expect(201);

      const results = await Promise.all([
        rename(first, one.id, { slug: 'race-won' }),
        rename(second, two.id, { slug: 'race-won' }),
      ]);

      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([200, 409]);
      const owners = await db
        .select({ companyId: companySlugs.companyId })
        .from(companySlugs)
        .where(eq(companySlugs.slug, 'race-won'));
      expect(owners).toHaveLength(1);
      const winner = owners[0].companyId;
      expect((await stored(winner)).slug).toBe('race-won');
      const loser = winner === one.id ? two.id : one.id;
      expect(await slugsOf(loser)).toEqual([loser === one.id ? 'race-one' : 'race-two']);
    });
  });

  describe('derived slugs', () => {
    it('skip the earlier slugs of other companies', async () => {
      await renamed('derived-hist', 'derived-hist-moved');
      const user = await signUp();

      const { body } = await create(user, { name: 'Derived Hist' }).expect(201);

      expect(body.slug).toBe('derived-hist-2');
      expect(await slugsOf(body.id)).toEqual(['derived-hist-2']);
    });

    it('skip them for the personal company of a sign-up too', async () => {
      await renamed('signup-hist', 'signup-hist-moved');

      const user = await signUp('signup_hist');

      const [personal] = await db
        .select({ id: companies.id, slug: companies.slug })
        .from(companies)
        .where(eq(companies.createdBy, user.id));
      expect(personal.slug).toBe('signup-hist-2');
      expect(await slugsOf(personal.id)).toEqual(['signup-hist-2']);
    });
  });

  describe('GET /companies/by-slug/:slug', () => {
    it('resolves the current slug for an active member, without X-Company-Id', async () => {
      const owner = await signUp();
      const { body: created } = await create(owner, { name: 'Find Me', slug: 'find-me' })
        .expect(201);

      const { body } = await bySlug(owner, 'find-me').expect(200);

      expect(body).toEqual({
        id: created.id,
        slug: 'find-me',
        name: 'Find Me',
        logoUrl: '',
        redirected: false,
      });
    });

    it('resolves an earlier slug to the current one with redirected: true', async () => {
      const { owner, id } = await renamed('find-old', 'find-new');

      const { body } = await bySlug(owner, 'find-old').expect(200);

      expect(body).toEqual({
        id,
        slug: 'find-new',
        name: 'Co find-old',
        logoUrl: '',
        redirected: true,
      });
    });

    it('answers a non-member exactly like a missing slug, for current and earlier slugs', async () => {
      const { id } = await renamed('hidden-old', 'hidden-new');
      const stranger = await signUp();
      const invited = await signUp();
      const disabled = await signUp();
      await db.insert(memberships).values([
        { companyId: id, userId: invited.id, status: 'invited' },
        { companyId: id, userId: disabled.id, status: 'disabled' },
      ]);
      const missing = await bySlug(stranger, 'no-such-company-slug').expect(404);
      expect(missing.body).toEqual(NOT_FOUND);

      for (const user of [stranger, invited, disabled]) {
        for (const slug of ['hidden-old', 'hidden-new']) {
          const res = await bySlug(user, slug).expect(404);
          expect(res.text).toBe(missing.text);
        }
      }
    });

    it('hides a deactivated company from its members but not from the platform admin', async () => {
      const owner = await signUp();
      const root = await platformAdmin();
      const { body: created } = await create(owner, { name: 'Off', slug: 'find-off' })
        .expect(201);
      await auth(http().post(`/companies/${created.id}/deactivate`), root).expect(200);

      const hidden = await bySlug(owner, 'find-off').expect(404);
      expect(hidden.body).toEqual(NOT_FOUND);
      const { body } = await bySlug(root, 'find-off').expect(200);
      expect(body).toEqual({
        id: created.id,
        slug: 'find-off',
        name: 'Off',
        logoUrl: '',
        redirected: false,
      });
    });

    it('lets the platform admin resolve any company, by current or earlier slug', async () => {
      const { id } = await renamed('root-old', 'root-new');
      const root = await platformAdmin();

      expect((await bySlug(root, 'root-old').expect(200)).body).toMatchObject({
        id,
        slug: 'root-new',
        redirected: true,
      });
      expect((await bySlug(root, 'root-new').expect(200)).body).toMatchObject({
        id,
        redirected: false,
      });
    });

    it('trims and lowercases the slug before looking it up', async () => {
      const { owner, id } = await renamed('case-old', 'case-new');
      const stranger = await signUp();
      const missing = await bySlug(stranger, 'case-missing').expect(404);

      for (const slug of ['CASE-NEW', 'Case-New', encodeURIComponent(' case-new ')]) {
        expect((await bySlug(owner, slug).expect(200)).body).toEqual({
          id,
          slug: 'case-new',
          name: 'Co case-old',
          logoUrl: '',
          redirected: false,
        });
        expect((await bySlug(stranger, slug).expect(404)).text).toBe(missing.text);
      }
      for (const slug of ['CASE-OLD', encodeURIComponent('case-old ')]) {
        expect((await bySlug(owner, slug).expect(200)).body).toEqual({
          id,
          slug: 'case-new',
          name: 'Co case-old',
          logoUrl: '',
          redirected: true,
        });
        expect((await bySlug(stranger, slug).expect(404)).text).toBe(missing.text);
      }
    });

    it('answers 401 without a token', async () => {
      const res = await bySlug(null, 'find-me').expect(401);
      expect(res.body.code).toBe('missing_credentials');
    });

    it('answers every slug the caller may not see byte for byte like a missing one', async () => {
      const { owner, id } = await renamed('hid-old', 'hid-new');
      const stranger = await signUp();
      const offOwner = await signUp();
      const root = await platformAdmin();
      const { body: off } = await create(offOwner, { name: 'Hid Off', slug: 'hid-off' })
        .expect(201);
      await rename(offOwner, off.id, { slug: 'hid-off-new' }).expect(200);
      await auth(http().post(`/companies/${off.id}/deactivate`), root).expect(200);
      const missing = await bySlug(stranger, 'hid-missing').expect(404);
      expect(missing.body).toEqual(NOT_FOUND);

      for (const slug of ['hid-old', 'hid-new', 'HID-NEW', encodeURIComponent('hid-new ')]) {
        const res = await bySlug(stranger, slug).expect(404);
        expect(res.text).toBe(missing.text);
      }
      for (const slug of ['HID-NEW', encodeURIComponent('hid-new ')]) {
        expect((await bySlug(owner, slug).expect(200)).body).toMatchObject({
          id,
          slug: 'hid-new',
          redirected: false,
        });
      }
      for (const slug of ['hid-off', 'hid-off-new']) {
        const res = await bySlug(offOwner, slug).expect(404);
        expect(res.text).toBe(missing.text);
      }

      expect((await bySlug(root, 'hid-off').expect(200)).body).toEqual({
        id: off.id,
        slug: 'hid-off-new',
        name: 'Hid Off',
        logoUrl: '',
        redirected: true,
      });
      expect((await bySlug(root, 'hid-old').expect(200)).body).toMatchObject({
        id,
        redirected: true,
      });
    });
  });

  describe('a reserved slug written another way', () => {
    it('is refused with 400 on create and rename, and a derived slug skips it', async () => {
      await renamed('pv-old', 'pv-moved');
      const user = await signUp();
      const { body: theirs } = await create(user, { name: 'Pv Mine', slug: 'pv-mine' })
        .expect(201);
      const before = await rows();

      for (const slug of ['PV-OLD', 'pv old', 'PV OLD']) {
        const created = await create(user, { name: 'Pv Taker', slug }).expect(400);
        expect(created.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
        const moved = await rename(user, theirs.id, { slug }).expect(400);
        expect(moved.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      }

      expect(await rows()).toEqual(before);
      expect(await stored(theirs.id)).toEqual({ name: 'Pv Mine', slug: 'pv-mine' });
      expect(await slugsOf(theirs.id)).toEqual(['pv-mine']);
      const { body } = await create(user, { name: 'PV Old' }).expect(201);
      expect(body.slug).toBe('pv-old-2');
    });
  });

  // A company created by the previous version, before the slug history, has
  // no company_slugs rows until it is renamed.
  describe('a company without reserved slugs', () => {
    it('still keeps its slug from others, and reserves it once renamed', async () => {
      const owner = await signUp();
      const { body: legacy } = await create(owner, { name: 'Legacy', slug: 'legacy-x' })
        .expect(201);
      await db.delete(companySlugs).where(eq(companySlugs.companyId, legacy.id));
      const other = await signUp();
      const { body: theirs } = await create(other, { name: 'Lx Other', slug: 'lx-other' })
        .expect(201);
      const before = await rows();

      expect((await create(other, { name: 'Lx Taker', slug: 'legacy-x' }).expect(409)).body)
        .toEqual(SLUG_TAKEN);
      expect((await rename(other, theirs.id, { slug: 'legacy-x' }).expect(409)).body)
        .toEqual(SLUG_TAKEN);

      expect(await rows()).toEqual(before);
      expect(await stored(theirs.id)).toEqual({ name: 'Lx Other', slug: 'lx-other' });
      expect(await slugsOf(theirs.id)).toEqual(['lx-other']);
      expect(await slugsOf(legacy.id)).toEqual([]);
      const { body: derived } = await create(other, { name: 'Legacy X' }).expect(201);
      expect(derived.slug).toBe('legacy-x-2');

      await rename(owner, legacy.id, { slug: 'legacy-x-new' }).expect(200);

      expect(await slugsOf(legacy.id)).toEqual(['legacy-x', 'legacy-x-new']);
      const afterRename = await rows();
      expect((await create(other, { name: 'Lx Taker', slug: 'legacy-x' }).expect(409)).body)
        .toEqual(SLUG_TAKEN);
      expect((await rename(other, theirs.id, { slug: 'legacy-x' }).expect(409)).body)
        .toEqual(SLUG_TAKEN);
      expect(await rows()).toEqual(afterRename);
      expect(await stored(theirs.id)).toEqual({ name: 'Lx Other', slug: 'lx-other' });
      expect((await bySlug(owner, 'legacy-x').expect(200)).body).toEqual({
        id: legacy.id,
        slug: 'legacy-x-new',
        name: 'Legacy',
        logoUrl: '',
        redirected: true,
      });
    });
  });
});
