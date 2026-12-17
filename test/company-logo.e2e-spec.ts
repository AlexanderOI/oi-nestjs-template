import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type request from 'supertest';
import type { App } from 'supertest/types.js';
import { CompanyRepository } from '#/modules/company/company.repository';
import { companies, memberships } from '#/schema';
import {
  e2eHelpers,
  type SignedUpUser,
  type TestApp,
} from './support/e2e-helpers.js';
import { createTestApp, TEST_API_URL } from './support/test-app.js';

// frontend-readiness T7b (S6, L24): the company logo on the public disk,
// managed by whoever holds company.edit in that company.
describe('Company logo (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let storage: TestApp['storage'];
  let close: () => Promise<void>;
  const { http, signUp, platformAdmin, rows } = e2eHelpers(() => ({ app, db }));

  // The first bytes of real files: what the type is detected from.
  const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
  const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex');
  const LOGO_KEY = /^logos\/[0-9a-f-]{36}\.(png|jpg)$/;
  const publicUrl = (key: string) => `${TEST_API_URL}/public/${key}`;
  const COMPANY_MISMATCH = {
    statusCode: 403,
    error: 'Forbidden',
    message: 'X-Company-Id must be the company in the path',
    code: 'company_mismatch',
  };

  beforeAll(async () => {
    ({ app, db, storage, close } = await createTestApp());
  });

  afterAll(() => close());

  afterEach(() => vi.restoreAllMocks());

  const auth = (req: request.Test, user: SignedUpUser, companyId?: string) => {
    req.set('Authorization', `Bearer ${user.token}`);
    return companyId ? req.set('X-Company-Id', companyId) : req;
  };

  const putLogo = (user: SignedUpUser | null, id: string, companyId?: string) => {
    const req = http().put(`/companies/${id}/logo`);
    return user ? auth(req, user, companyId) : req;
  };

  const deleteLogo = (user: SignedUpUser | null, id: string, companyId?: string) => {
    const req = http().delete(`/companies/${id}/logo`);
    return user ? auth(req, user, companyId) : req;
  };

  const storedLogo = async (companyId: string) =>
    (
      await db
        .select({ logo: companies.logo })
        .from(companies)
        .where(eq(companies.id, companyId))
    )[0].logo;

  const newKeys = (before: string[]) =>
    storage.public.keys().filter((key) => !before.includes(key));

  // A user and a company it created (so it is its Admin).
  const owned = async () => {
    const owner = await signUp();
    const { body } = await auth(http().post('/companies'), owner)
      .send({ name: `Logo ${owner.username}` })
      .expect(201);
    return { owner, company: body as { id: string; slug: string; name: string; createdAt: string } };
  };

  // A company whose logo is a PNG already: what a refused request must keep.
  const withLogo = async () => {
    const { owner, company } = await owned();
    const before = storage.public.keys();
    await putLogo(owner, company.id, company.id).attach('logo', PNG, 'logo.png').expect(200);
    const [key] = newKeys(before);
    return { owner, company, key };
  };

  describe('PUT /companies/:id/logo', () => {
    it('stores a PNG on the public disk and answers the company with its public URL', async () => {
      const { owner, company } = await owned();
      const before = storage.public.keys();

      const res = await putLogo(owner, company.id, company.id)
        .attach('logo', PNG, 'logo.png')
        .expect(200);

      const [key] = newKeys(before);
      expect(key).toMatch(LOGO_KEY);
      expect(key.endsWith('.png')).toBe(true);
      expect(res.body).toEqual({
        id: company.id,
        name: company.name,
        slug: company.slug,
        active: true,
        createdAt: company.createdAt,
        logoUrl: publicUrl(key),
      });
      expect(await storedLogo(company.id)).toBe(key);
      expect(await storage.public.getBuffer(key)).toEqual(PNG);
      expect(await storage.public.stat(key)).toMatchObject({
        contentType: 'image/png',
        cacheControl: 'public, max-age=31536000, immutable',
      });
    });

    it('replaces the logo, deleting the previous file only after saving the new one', async () => {
      const { owner, company, key: previous } = await withLogo();
      const before = storage.public.keys();
      const remove = storage.public.delete.bind(storage.public);
      const atDelete: { keys: string[]; stored: string }[] = [];
      const deleteFile = vi.spyOn(storage.public, 'delete');
      deleteFile.mockImplementation(async (keys, options) => {
        atDelete.push({ keys: storage.public.keys(), stored: await storedLogo(company.id) });
        return remove(keys, options);
      });

      const res = await putLogo(owner, company.id, company.id)
        .attach('logo', JPEG, 'new.jpg')
        .expect(200);

      const [key] = newKeys(before);
      expect(key).toMatch(LOGO_KEY);
      expect(key.endsWith('.jpg')).toBe(true);
      expect(res.body.logoUrl).toBe(publicUrl(key));
      expect(await storedLogo(company.id)).toBe(key);
      expect(storage.public.keys()).not.toContain(previous);
      expect(atDelete).toEqual([
        { keys: expect.arrayContaining([previous, key]), stored: key },
      ]);
      expect(deleteFile).toHaveBeenCalledWith(previous);
    });

    it('deletes the new file and keeps the previous logo when saving fails', async () => {
      const { owner, company, key } = await withLogo();
      const before = storage.public.keys();
      vi.spyOn(app.get(CompanyRepository), 'replaceLogo').mockRejectedValueOnce(
        new Error('database down'),
      );

      await putLogo(owner, company.id, company.id).attach('logo', JPEG, 'new.jpg').expect(500);

      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(company.id)).toBe(key);
    });

    it('lets the platform admin set the logo of a company it is not a member of', async () => {
      const { company } = await owned();
      const root = await platformAdmin();
      const before = storage.public.keys();

      const res = await putLogo(root, company.id, company.id)
        .attach('logo', PNG, 'logo.png')
        .expect(200);

      const [key] = newKeys(before);
      expect(res.body.logoUrl).toBe(publicUrl(key));
      expect(await storedLogo(company.id)).toBe(key);
    });

    it('refuses text named .png with 415 unsupported_file_type, storing nothing', async () => {
      const { owner, company, key } = await withLogo();
      const before = storage.public.keys();

      const res = await putLogo(owner, company.id, company.id)
        .attach('logo', Buffer.from('just some text, not an image'), {
          filename: 'logo.png',
          contentType: 'image/png',
        })
        .expect(415);

      expect(res.body).toEqual({
        statusCode: 415,
        error: 'Unsupported Media Type',
        message: 'File type not allowed. Allowed types: image/jpeg, image/png, image/webp',
        code: 'unsupported_file_type',
      });
      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(company.id)).toBe(key);
    });

    it('refuses a file over 2 MiB with 413 file_too_large, storing nothing', async () => {
      const { owner, company, key } = await withLogo();
      const before = storage.public.keys();
      const tooLarge = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 - PNG.length + 1)]);

      const res = await putLogo(owner, company.id, company.id)
        .attach('logo', tooLarge, 'big.png')
        .expect(413);

      expect(res.body).toEqual({
        statusCode: 413,
        error: 'Payload Too Large',
        message: 'File too large',
        code: 'file_too_large',
      });
      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(company.id)).toBe(key);
    });

    it('accepts a file of exactly 2 MiB', async () => {
      const { owner, company } = await owned();
      const exact = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 - PNG.length)]);

      await putLogo(owner, company.id, company.id).attach('logo', exact, 'big.png').expect(200);
    });

    it('answers 400 file_required without the file, changing nothing', async () => {
      const { owner, company, key } = await withLogo();
      const before = storage.public.keys();

      const res = await putLogo(owner, company.id, company.id).field('note', 'x').expect(400);

      expect(res.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Attach the file as the "logo" field',
        code: 'file_required',
      });
      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(company.id)).toBe(key);
    });

    it('answers 403 company_mismatch for another company in the path, deleting the upload', async () => {
      const mine = await owned();
      const theirs = await withLogo();
      const before = storage.public.keys();
      const counts = await rows();

      const res = await putLogo(mine.owner, theirs.company.id, mine.company.id)
        .attach('logo', PNG, 'logo.png')
        .expect(403);

      expect(res.body).toEqual(COMPANY_MISMATCH);
      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(theirs.company.id)).toBe(theirs.key);
      expect(await storedLogo(mine.company.id)).toBe('');
      expect(await rows()).toEqual(counts);
    });

    it('answers 400 for an id that is not a UUID, deleting the upload', async () => {
      const { owner, company } = await owned();
      const before = storage.public.keys();

      const res = await putLogo(owner, 'not-a-uuid', company.id)
        .attach('logo', PNG, 'logo.png')
        .expect(400);

      expect(res.body).toEqual({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Validation failed (uuid is expected)',
      });
      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(company.id)).toBe('');
    });

    it('answers 403 to a member without company.edit and 400 company_required without the header, storing nothing', async () => {
      const { company, key } = await withLogo();
      const member = await signUp();
      await db.insert(memberships).values({ companyId: company.id, userId: member.id, status: 'active' });
      const before = storage.public.keys();

      const denied = await putLogo(member, company.id, company.id)
        .attach('logo', PNG, 'logo.png')
        .expect(403);
      expect(denied.body).toEqual({ statusCode: 403, error: 'Forbidden', message: 'Forbidden' });
      const missing = await putLogo(member, company.id)
        .attach('logo', PNG, 'logo.png')
        .expect(400);
      expect(missing.body.code).toBe('company_required');

      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(company.id)).toBe(key);
    });

    it('answers 401 without a token, storing nothing', async () => {
      const { company } = await owned();
      const before = storage.public.keys();

      await putLogo(null, company.id).attach('logo', PNG, 'logo.png').expect(401);

      expect(storage.public.keys()).toEqual(before);
    });
  });

  describe('DELETE /companies/:id/logo', () => {
    it('removes the logo and its file, and answers the company with logoUrl ""', async () => {
      const { owner, company, key } = await withLogo();

      const res = await deleteLogo(owner, company.id, company.id).expect(200);

      expect(res.body).toEqual({
        id: company.id,
        name: company.name,
        slug: company.slug,
        active: true,
        createdAt: company.createdAt,
        logoUrl: '',
      });
      expect(await storedLogo(company.id)).toBe('');
      expect(storage.public.keys()).not.toContain(key);
    });

    it('changes and deletes nothing when there is no logo', async () => {
      const { owner, company } = await owned();
      const before = storage.public.keys();

      const res = await deleteLogo(owner, company.id, company.id).expect(200);

      expect(res.body.logoUrl).toBe('');
      expect(storage.public.keys()).toEqual(before);
    });

    it('refuses another company in the path, a member without company.edit and a missing token, keeping the logo', async () => {
      const mine = await owned();
      const theirs = await withLogo();
      const member = await signUp();
      await db
        .insert(memberships)
        .values({ companyId: theirs.company.id, userId: member.id, status: 'active' });
      const before = storage.public.keys();

      const mismatch = await deleteLogo(mine.owner, theirs.company.id, mine.company.id).expect(403);
      expect(mismatch.body).toEqual(COMPANY_MISMATCH);
      await deleteLogo(member, theirs.company.id, theirs.company.id).expect(403);
      await deleteLogo(null, theirs.company.id).expect(401);
      const bad = await deleteLogo(mine.owner, 'not-a-uuid', mine.company.id).expect(400);
      expect(bad.body.message).toBe('Validation failed (uuid is expected)');

      expect(storage.public.keys()).toEqual(before);
      expect(await storedLogo(theirs.company.id)).toBe(theirs.key);
    });
  });

  describe('a refused request', () => {
    // An AVIF header: an image, but not one of the allowed types.
    const AVIF = Buffer.from('0000001c667479706176696600000000617669666d696631', 'hex');

    const logos = async () =>
      db
        .select({ id: companies.id, logo: companies.logo })
        .from(companies)
        .orderBy(companies.id);

    it('stores no file and changes no row or logo, whatever the reason', async () => {
      const root = await platformAdmin();
      const mine = await owned();
      const theirs = await withLogo();
      const off = await withLogo();
      await auth(http().post(`/companies/${off.company.id}/deactivate`), root).expect(200);
      const stranger = await signUp();
      const member = await signUp();
      await db
        .insert(memberships)
        .values({ companyId: theirs.company.id, userId: member.id, status: 'active' });
      const tooLarge = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 - PNG.length + 1)]);
      const keys = storage.public.keys();
      const counts = await rows();
      const stored = await logos();
      const id = theirs.company.id;

      const refused = [
        [putLogo(stranger, id, id).attach('logo', PNG, 'a.png'), 403],
        [putLogo(member, id, id).attach('logo', PNG, 'a.png'), 403],
        [putLogo(mine.owner, id, mine.company.id).attach('logo', PNG, 'a.png'), 403],
        [putLogo(theirs.owner, id).attach('logo', PNG, 'a.png'), 400],
        [putLogo(theirs.owner, 'not-a-uuid', id).attach('logo', PNG, 'a.png'), 400],
        [
          putLogo(theirs.owner, id, id).attach('logo', Buffer.from('plain text'), {
            filename: 'a.txt',
            contentType: 'text/plain',
          }),
          415,
        ],
        [putLogo(theirs.owner, id, id).attach('logo', tooLarge, 'big.png'), 413],
        [putLogo(theirs.owner, id, id).attach('logo', AVIF, 'a.avif'), 415],
        [
          putLogo(off.owner, off.company.id, off.company.id).attach('logo', PNG, 'a.png'),
          403,
        ],
        [deleteLogo(mine.owner, id, mine.company.id), 403],
      ] as const;

      for (const [req, status] of refused) {
        await req.expect(status);
      }

      expect(storage.public.keys()).toEqual(keys);
      expect(await rows()).toEqual(counts);
      expect(await logos()).toEqual(stored);
    });
  });

  describe('logoUrl in every company response', () => {
    it('never answers the old slug or the logo key after a rename and an upload', async () => {
      const owner = await signUp();
      const root = await platformAdmin();
      const { body: created } = await auth(http().post('/companies'), owner)
        .send({ name: 'Leak Check', slug: 'leak-before' })
        .expect(201);
      const id = created.id as string;
      const patched = await auth(http().patch(`/companies/${id}`), owner, id)
        .send({ slug: 'leak-after' })
        .expect(200);
      await putLogo(owner, id, id).attach('logo', PNG, 'logo.png').expect(200);

      const responses = [
        patched,
        await auth(http().get('/companies/mine'), owner).expect(200),
        await auth(http().get(`/companies/${id}`), root).expect(200),
        await auth(http().get('/companies').query({ q: 'Leak Check' }), root).expect(200),
        await auth(http().get('/companies/by-slug/leak-before'), owner).expect(200),
      ];

      for (const res of responses) {
        expect(res.text).not.toContain('leak-before');
        expect(res.text).not.toContain('"logos/');
        expect(res.text).toContain('"logoUrl"');
      }
    });

    it('is the public URL in GET /companies/mine, /companies, /companies/:id, PATCH, by-slug and (de)activation', async () => {
      const { owner, company, key } = await withLogo();
      const root = await platformAdmin();
      const url = publicUrl(key);

      const mine = await auth(http().get('/companies/mine'), owner).expect(200);
      expect(mine.body).toContainEqual({
        id: company.id,
        name: company.name,
        slug: company.slug,
        logoUrl: url,
        roles: ['Admin'],
        isAdmin: true,
      });
      const listed = await auth(http().get('/companies').query({ limit: 100 }), root).expect(200);
      expect(listed.body.items).toContainEqual({
        id: company.id,
        name: company.name,
        slug: company.slug,
        active: true,
        createdAt: company.createdAt,
        logoUrl: url,
      });
      expect((await auth(http().get(`/companies/${company.id}`), root).expect(200)).body.logoUrl)
        .toBe(url);
      const patched = await auth(http().patch(`/companies/${company.id}`), owner, company.id)
        .send({ name: 'Logo renamed' })
        .expect(200);
      expect(patched.body.logoUrl).toBe(url);
      expect((await auth(http().get(`/companies/by-slug/${company.slug}`), owner).expect(200)).body)
        .toEqual({ id: company.id, slug: company.slug, name: 'Logo renamed', logoUrl: url, redirected: false });
      for (const action of ['deactivate', 'reactivate']) {
        const res = await auth(http().post(`/companies/${company.id}/${action}`), root).expect(200);
        expect(res.body.logoUrl).toBe(url);
      }
    });

    it('is "" for a company without logo, POST /companies included, and never exposes the key', async () => {
      const owner = await signUp();

      const { body } = await auth(http().post('/companies'), owner)
        .send({ name: 'No logo yet' })
        .expect(201);

      expect(body).toEqual({
        id: expect.any(String),
        name: 'No logo yet',
        slug: 'no-logo-yet',
        active: true,
        createdAt: expect.any(String),
        logoUrl: '',
      });
      const mine = await auth(http().get('/companies/mine'), owner).expect(200);
      for (const item of mine.body) {
        expect(item.logoUrl).toBe('');
        expect(item).not.toHaveProperty('logo');
      }
    });
  });
});
