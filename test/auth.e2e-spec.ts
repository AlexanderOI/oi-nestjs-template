import type { INestApplication } from '@nestjs/common';
import { count, eq } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UserRepository } from '#/modules/user/user.repository';
import { refreshTokens, users } from '#/schema';
import { e2eHelpers, type TestApp } from './support/e2e-helpers.js';
import {
  CLEARED_COOKIE,
  REFRESH_COOKIE_ATTRIBUTES,
  refreshCookieOf,
} from './support/refresh-cookie.js';
import { createTestApp, TEST_API_URL } from './support/test-app.js';

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let storage: TestApp['storage'];
  let mailbox: TestApp['mailbox'];
  let close: () => Promise<void>;

  const ana = {
    email: 'ana@example.com',
    username: 'ana',
    name: 'Ana',
    password: 'secret-123',
  };

  beforeAll(async () => {
    ({ app, db, storage, mailbox, close } = await createTestApp());
  });

  afterAll(() => close());

  const signUp = (body: object) =>
    request(app.getHttpServer()).post('/auth/sign-up').send(body);
  const signIn = (body: object) =>
    request(app.getHttpServer()).post('/auth/sign-in').send(body);
  const me = () => request(app.getHttpServer()).get('/auth/me');

  const refreshTokenRows = async () =>
    (await db.select({ n: count() }).from(refreshTokens))[0].n;

  describe('POST /auth/sign-up', () => {
    it('creates the user without returning the password', async () => {
      const res = await signUp({ ...ana, username: ' Ana ' }).expect(201);

      expect(res.body).toMatchObject({
        email: ana.email,
        username: 'ana',
        name: ana.name,
        verified: false,
      });
      expect(res.body).not.toHaveProperty('password');
    });

    // The email transform moved to NormalizeEmail() (shared with change-email).
    it('stores the email trimmed and lowercased', async () => {
      const res = await signUp({
        ...ana,
        email: ' Zed.Mixed@Example.COM ',
        username: 'zed',
      }).expect(201);

      expect(res.body.email).toBe('zed.mixed@example.com');
    });

    it('refuses a taken email or username with 409', async () => {
      await signUp({ ...ana, username: 'other' }).expect(409);
      await signUp({
        ...ana,
        email: 'other@example.com',
        username: 'ANA',
      }).expect(409);
    });

    it.each([
      ['an invalid email', { email: 'not-an-email' }],
      ['a short password', { password: 'short' }],
      ['a username with spaces', { username: 'a b' }],
      ['a username with @', { username: 'ana@x' }],
      ['a missing name', { name: undefined }],
    ])('rejects %s with 400', async (_case, override) => {
      await signUp({
        ...ana,
        email: 'new@example.com',
        username: 'new_user',
        ...override,
      }).expect(400);
    });

    it('rejects fields that are not in the DTO, creating no account', async () => {
      const res = await signUp({
        ...ana,
        email: 'eve@example.com',
        username: 'eve',
        verified: true,
      }).expect(400);

      expect(res.body.message).toEqual(['property verified should not exist']);
      await signIn({ email: 'eve@example.com', password: ana.password }).expect(401);
    });
  });

  describe('POST /auth/sign-in', () => {
    // frontend-readiness T4 (S3, S11): the refresh token lives in a cookie.
    it('returns the access token with 200 and the refresh token only in its cookie', async () => {
      const res = await signIn({
        email: ' ANA@example.com ',
        password: ana.password,
      }).expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      expect(refreshCookieOf(res)).toEqual({
        value: expect.stringMatching(/.{20,}/),
        attributes: REFRESH_COOKIE_ATTRIBUTES,
      });
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `refresh_token=${refreshCookieOf(res)!.value}`)
        .expect(200);
    });

    it('with X-Auth-Transport: body returns the refresh token in the body and sets no cookie', async () => {
      const res = await signIn({ email: ana.email, password: ana.password })
        .set('X-Auth-Transport', 'body')
        .expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
        refreshToken: expect.any(String),
      });
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('sets no cookie when the password is wrong', async () => {
      const res = await signIn({
        email: ana.email,
        password: 'wrong-password',
      }).expect(401);

      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('answers a wrong password and an unknown email identically', async () => {
      const wrongPassword = await signIn({
        email: ana.email,
        password: 'wrong-password',
      });
      const unknownEmail = await signIn({
        email: 'nobody@example.com',
        password: ana.password,
      });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(unknownEmail.body).toEqual(wrongPassword.body);
    });
  });

  describe('GET /auth/me', () => {
    it('returns 401 without a token or with an invalid one', async () => {
      await me().expect(401);
      await me().set('Authorization', 'Bearer not-a-jwt').expect(401);
    });

    it('returns the signed-in user', async () => {
      const { body } = await signIn({
        email: ana.email,
        password: ana.password,
      }).expect(200);

      const res = await me()
        .set('Authorization', `Bearer ${body.accessToken}`)
        .expect(200);

      expect(res.body).toMatchObject({ email: ana.email, username: 'ana' });
      expect(res.body).not.toHaveProperty('password');
    });
  });

  // frontend-readiness T2 (S1): each user edits their own name and username.
  describe('PATCH /auth/me', () => {
    const { signUp: signUpAndIn } = e2eHelpers(() => ({ app, db }));
    const patchMe = (token: string) =>
      request(app.getHttpServer())
        .patch('/auth/me')
        .set('Authorization', `Bearer ${token}`);
    const profileOf = async (token: string) =>
      (await me().set('Authorization', `Bearer ${token}`).expect(200)).body;

    it('changes the name and answers the profile as GET /auth/me shows it', async () => {
      const bea = await signUpAndIn('bea');
      const before = await profileOf(bea.token);

      const res = await patchMe(bea.token)
        .send({ name: '  Bea Smith ' })
        .expect(200);

      expect(res.body).toEqual({ ...before, name: 'Bea Smith' });
      expect(await profileOf(bea.token)).toEqual(res.body);
    });

    // The same access token keeps working: the token version is not bumped.
    it('stores a new username lowercased, and the access token keeps working', async () => {
      const cid = await signUpAndIn('cid');

      const res = await patchMe(cid.token)
        .send({ username: 'CID_New' })
        .expect(200);

      expect(res.body).toMatchObject({ username: 'cid_new', name: 'cid' });
      expect(await profileOf(cid.token)).toMatchObject({
        username: 'cid_new',
        name: 'cid',
      });
    });

    it("answers 409 username_taken for another user's username and changes nothing", async () => {
      await signUpAndIn('dora');
      const eli = await signUpAndIn('eli');
      const before = await profileOf(eli.token);

      const res = await patchMe(eli.token)
        .send({ name: 'Eli New', username: 'DORA' })
        .expect(409);

      expect(res.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'Username already registered',
        code: 'username_taken',
      });
      expect(await profileOf(eli.token)).toEqual(before);
    });

    it.each([
      ['an invalid username', { username: 'a b' }],
      ['a too short username', { username: 'ab' }],
      ['an empty name', { name: '   ' }],
      ['a null name', { name: null }],
      ['a name over 100 characters', { name: 'x'.repeat(101) }],
      ['an unknown field (email)', { email: 'new@example.com' }],
      [
        'an unknown field next to a valid one',
        { name: 'New Name', email: 'new@example.com' },
      ],
    ])('rejects %s with 400 and changes nothing', async (_case, body) => {
      const user = await signUpAndIn();
      const before = await profileOf(user.token);

      const res = await patchMe(user.token).send(body).expect(400);

      expect(res.body).toMatchObject({ statusCode: 400, error: 'Bad Request' });
      expect(await profileOf(user.token)).toEqual(before);
    });

    it('names the unknown field in the 400', async () => {
      const user = await signUpAndIn();

      const res = await patchMe(user.token)
        .send({ email: 'new@example.com' })
        .expect(400);

      expect(res.body.message).toEqual(['property email should not exist']);
    });

    it('answers an empty body, or the current values, with 200 and the current profile', async () => {
      const gus = await signUpAndIn('gus');
      const before = await profileOf(gus.token);

      expect((await patchMe(gus.token).send({}).expect(200)).body).toEqual(
        before,
      );
      expect((await patchMe(gus.token).expect(200)).body).toEqual(before);
      expect(
        (
          await patchMe(gus.token)
            .send({ name: 'gus', username: 'GUS' })
            .expect(200)
        ).body,
      ).toEqual(before);
      expect(await profileOf(gus.token)).toEqual(before);
    });

    it('returns 401 without a token', async () => {
      await request(app.getHttpServer())
        .patch('/auth/me')
        .send({ name: 'Nobody' })
        .expect(401);
    });
  });

  // frontend-readiness T3 (S2, S12): the avatar is the storage module's first
  // consumer. The public disk is an InMemoryDisk (createTestApp).
  describe('PUT and DELETE /auth/me/avatar', () => {
    const { signUp } = e2eHelpers(() => ({ app, db }));
    let seq = 0;
    const signUpAndIn = () => signUp(`avatar_${++seq}`);
    // The first bytes of real files: what the type is detected from.
    const PNG = Buffer.from(
      '89504e470d0a1a0a0000000d494844520000000100000001',
      'hex',
    );
    const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex');
    const AVATAR_KEY = /^avatars\/[0-9a-f-]{36}\.(png|jpg)$/;
    const publicUrl = (key: string) => `${TEST_API_URL}/public/${key}`;

    const putAvatar = (token?: string) => {
      const req = request(app.getHttpServer()).put('/auth/me/avatar');
      return token ? req.set('Authorization', `Bearer ${token}`) : req;
    };
    const deleteAvatar = (token?: string) => {
      const req = request(app.getHttpServer()).delete('/auth/me/avatar');
      return token ? req.set('Authorization', `Bearer ${token}`) : req;
    };
    const profileOf = async (token: string) =>
      (await me().set('Authorization', `Bearer ${token}`).expect(200)).body;
    const storedAvatar = async (userId: string) =>
      (
        await db
          .select({ avatar: users.avatar })
          .from(users)
          .where(eq(users.id, userId))
      )[0].avatar;
    const newKeys = (before: string[]) =>
      storage.public.keys().filter((key) => !before.includes(key));

    // A user with a PNG avatar already: what a refused upload must keep.
    const withAvatar = async () => {
      const user = await signUpAndIn();
      const before = storage.public.keys();
      await putAvatar(user.token).attach('avatar', PNG, 'me.png').expect(200);
      const [key] = newKeys(before);
      return { ...user, key };
    };

    afterEach(() => vi.restoreAllMocks());

    it('stores a PNG on the public disk and answers the profile with its public URL', async () => {
      const user = await signUpAndIn();
      const profile = await profileOf(user.token);
      expect(profile.avatar).toBe('');
      const before = storage.public.keys();

      const res = await putAvatar(user.token)
        .attach('avatar', PNG, 'me.png')
        .expect(200);

      const [key] = newKeys(before);
      expect(key).toMatch(AVATAR_KEY);
      expect(key.endsWith('.png')).toBe(true);
      expect(res.body).toEqual({ ...profile, avatar: publicUrl(key) });
      expect(await profileOf(user.token)).toEqual(res.body);
      expect(await storedAvatar(user.id)).toBe(key);
      expect(await storage.public.getBuffer(key)).toEqual(PNG);
      expect(await storage.public.stat(key)).toMatchObject({
        contentType: 'image/png',
        cacheControl: 'public, max-age=31536000, immutable',
      });
    });

    it('serves the stored avatar at its URL with the local driver, without a token', async () => {
      const user = await withAvatar();

      const res = await request(app.getHttpServer())
        .get(`/public/${user.key}`)
        .expect(200);

      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['cache-control']).toBe(
        'public, max-age=31536000, immutable',
      );
      expect(res.body).toEqual(PNG);
    });

    it('replaces the avatar, deleting the previous file only after saving the new one', async () => {
      const user = await withAvatar();
      const before = storage.public.keys();
      const remove = storage.public.delete.bind(storage.public);
      const atDelete: { keys: string[]; stored: string }[] = [];
      const deleteFile = vi.spyOn(storage.public, 'delete');
      deleteFile.mockImplementation(async (keys, options) => {
        atDelete.push({
          keys: storage.public.keys(),
          stored: await storedAvatar(user.id),
        });
        return remove(keys, options);
      });

      const res = await putAvatar(user.token)
        .attach('avatar', JPEG, 'new.jpg')
        .expect(200);

      const [key] = newKeys(before);
      expect(key).toMatch(AVATAR_KEY);
      expect(key.endsWith('.jpg')).toBe(true);
      expect(res.body.avatar).toBe(publicUrl(key));
      expect(await storedAvatar(user.id)).toBe(key);
      expect(storage.public.keys()).not.toContain(user.key);
      expect(atDelete).toEqual([
        { keys: expect.arrayContaining([user.key, key]), stored: key },
      ]);
      expect(deleteFile).toHaveBeenCalledWith(user.key);
    });

    it('deletes the new file and keeps the previous avatar when saving fails', async () => {
      const user = await withAvatar();
      const before = storage.public.keys();
      vi.spyOn(app.get(UserRepository), 'replaceAvatar').mockRejectedValueOnce(
        new Error('database down'),
      );

      await putAvatar(user.token).attach('avatar', JPEG, 'new.jpg').expect(500);

      expect(storage.public.keys()).toEqual(before);
      expect(await storedAvatar(user.id)).toBe(user.key);
    });

    it('stores a PNG renamed to .jpg as a PNG', async () => {
      const user = await signUpAndIn();
      const before = storage.public.keys();

      const res = await putAvatar(user.token)
        .attach('avatar', PNG, {
          filename: 'me.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);

      const [key] = newKeys(before);
      expect(key.endsWith('.png')).toBe(true);
      expect(res.body.avatar).toBe(publicUrl(key));
      expect((await storage.public.stat(key)).contentType).toBe('image/png');
    });

    it('refuses text named .png with 415 unsupported_file_type, storing nothing', async () => {
      const user = await withAvatar();
      const before = storage.public.keys();

      const res = await putAvatar(user.token)
        .attach('avatar', Buffer.from('just some text, not an image'), {
          filename: 'me.png',
          contentType: 'image/png',
        })
        .expect(415);

      expect(res.body).toEqual({
        statusCode: 415,
        error: 'Unsupported Media Type',
        message:
          'File type not allowed. Allowed types: image/jpeg, image/png, image/webp',
        code: 'unsupported_file_type',
      });
      expect(storage.public.keys()).toEqual(before);
      expect(await storedAvatar(user.id)).toBe(user.key);
    });

    it('refuses a file over 2 MiB with 413 file_too_large, storing nothing', async () => {
      const user = await withAvatar();
      const before = storage.public.keys();
      const tooLarge = Buffer.concat([
        PNG,
        Buffer.alloc(2 * 1024 * 1024 - PNG.length + 1),
      ]);

      const res = await putAvatar(user.token)
        .attach('avatar', tooLarge, 'big.png')
        .expect(413);

      expect(res.body).toEqual({
        statusCode: 413,
        error: 'Payload Too Large',
        message: 'File too large',
        code: 'file_too_large',
      });
      expect(storage.public.keys()).toEqual(before);
      expect(await storedAvatar(user.id)).toBe(user.key);
    });

    it('accepts a file of exactly 2 MiB', async () => {
      const user = await signUpAndIn();
      const exact = Buffer.concat([
        PNG,
        Buffer.alloc(2 * 1024 * 1024 - PNG.length),
      ]);

      await putAvatar(user.token)
        .attach('avatar', exact, 'big.png')
        .expect(200);
    });

    it.each([
      ['no body', (req: request.Test) => req],
      [
        'a form without the file',
        (req: request.Test) => req.field('note', 'x'),
      ],
    ])(
      'answers 400 file_required with %s, changing nothing',
      async (_case, send) => {
        const user = await withAvatar();
        const before = storage.public.keys();

        const res = await send(putAvatar(user.token)).expect(400);

        expect(res.body).toEqual({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Attach the file as the "avatar" field',
          code: 'file_required',
        });
        expect(storage.public.keys()).toEqual(before);
        expect(await storedAvatar(user.id)).toBe(user.key);
      },
    );

    it('answers 401 without a token, storing nothing', async () => {
      const before = storage.public.keys();

      await putAvatar().attach('avatar', PNG, 'me.png').expect(401);

      expect(storage.public.keys()).toEqual(before);
    });

    it('DELETE removes the avatar and its file, and answers the profile with avatar ""', async () => {
      const user = await withAvatar();
      const profile = await profileOf(user.token);

      const res = await deleteAvatar(user.token).expect(200);

      expect(res.body).toEqual({ ...profile, avatar: '' });
      expect(await profileOf(user.token)).toEqual(res.body);
      expect(await storedAvatar(user.id)).toBe('');
      expect(storage.public.keys()).not.toContain(user.key);
    });

    it('DELETE without an avatar answers the profile and deletes nothing', async () => {
      const user = await signUpAndIn();
      const before = storage.public.keys();

      const res = await deleteAvatar(user.token).expect(200);

      expect(res.body.avatar).toBe('');
      expect(storage.public.keys()).toEqual(before);
    });

    it('DELETE answers 401 without a token', async () => {
      await deleteAvatar().expect(401);
    });
  });

  // frontend-readiness T4 (S3, S11): browsers keep the refresh token in the
  // refresh_token cookie; Next.js SSR forwards it with no Origin.
  describe('the refresh_token cookie', () => {
    const signInWithCookie = async () => {
      const res = await signIn({
        email: ana.email,
        password: ana.password,
      }).expect(200);
      return refreshCookieOf(res)!.value;
    };
    const withCookie = (path: string, cookie: string, origin?: string) => {
      const req = request(app.getHttpServer())
        .post(path)
        .set('Cookie', `refresh_token=${encodeURIComponent(cookie)}`);
      return origin ? req.set('Origin', origin) : req;
    };
    const MISSING = {
      statusCode: 401,
      error: 'Unauthorized',
      message:
        'No refresh token: send the refresh_token cookie or refreshToken',
      code: 'missing_refresh_token',
    };
    const ORIGIN_NOT_ALLOWED = {
      statusCode: 403,
      error: 'Forbidden',
      message: 'Origin not allowed to use the refresh_token cookie',
      code: 'origin_not_allowed',
    };

    it('refreshes with the cookie alone: a new access token and a rotated cookie', async () => {
      const first = await signInWithCookie();

      const res = await withCookie('/auth/refresh', first).expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const second = refreshCookieOf(res)!;
      expect(second.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
      expect(second.value).not.toBe(first);
      await me()
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
      await withCookie('/auth/refresh', second.value).expect(200);
    });

    it('accepts the cookie from an Origin in CORS_ORIGINS', async () => {
      const cookie = await signInWithCookie();

      const res = await withCookie(
        '/auth/refresh',
        cookie,
        'http://admin.test',
      ).expect(200);

      expect(refreshCookieOf(res)!.attributes).toEqual(
        REFRESH_COOKIE_ATTRIBUTES,
      );
    });

    it('clears the cookie when a used one comes back, and revokes the sign-in', async () => {
      const first = await signInWithCookie();
      const second = refreshCookieOf(
        await withCookie('/auth/refresh', first).expect(200),
      )!.value;

      const reused = await withCookie('/auth/refresh', first).expect(401);

      expect(reused.body).toEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Refresh token reused',
      });
      expect(refreshCookieOf(reused)).toEqual(CLEARED_COOKIE);
      const newer = await withCookie('/auth/refresh', second).expect(401);
      expect(refreshCookieOf(newer)).toEqual(CLEARED_COOKIE);
    });

    it('clears an unknown cookie with 401', async () => {
      const res = await withCookie(
        '/auth/refresh',
        'not-a-refresh-token',
      ).expect(401);

      expect(res.body).toEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Refresh token invalid',
      });
      expect(refreshCookieOf(res)).toEqual(CLEARED_COOKIE);
    });

    it.each(['/auth/refresh', '/auth/sign-out'])(
      '%s refuses the cookie from an Origin outside CORS_ORIGINS, spending nothing',
      async (path) => {
        const cookie = await signInWithCookie();
        const before = await refreshTokenRows();

        const res = await withCookie(path, cookie, 'http://evil.test').expect(
          403,
        );

        expect(res.body).toEqual(ORIGIN_NOT_ALLOWED);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(await refreshTokenRows()).toBe(before);
        await withCookie('/auth/refresh', cookie).expect(200);
      },
    );

    it.each(['/auth/refresh', '/auth/sign-out'])(
      '%s without the cookie or refreshToken answers 401 missing_refresh_token',
      async (path) => {
        const before = await refreshTokenRows();

        const res = await request(app.getHttpServer()).post(path).expect(401);

        expect(res.body).toEqual(MISSING);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(await refreshTokenRows()).toBe(before);
      },
    );

    // CORS_ORIGINS is http://front.test,http://admin.test: only an exact match
    // passes, not another case, port, path, scheme or subdomain, nor `null`
    // (sandboxed frames, file://).
    it.each(
      ['/auth/refresh', '/auth/sign-out'].flatMap((path) =>
        [
          'null',
          'HTTP://ADMIN.TEST',
          'http://admin.test:80',
          'http://admin.test/',
          'https://admin.test',
          'http://evil.admin.test',
        ].map((origin) => [path, origin]),
      ),
    )('%s refuses the cookie from Origin %s', async (path, origin) => {
      const cookie = await signInWithCookie();
      const before = await refreshTokenRows();

      const res = await withCookie(path, cookie, origin).expect(403);

      expect(res.body).toEqual(ORIGIN_NOT_ALLOWED);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await refreshTokenRows()).toBe(before);
      await withCookie('/auth/refresh', cookie).expect(200);
    });

    // The token came from the httpOnly cookie: X-Auth-Transport: body must not
    // hand its successor to page scripts.
    it('keeps a cookie-borne token in the cookie even with X-Auth-Transport: body', async () => {
      const first = await signInWithCookie();

      const res = await withCookie('/auth/refresh', first, 'http://front.test')
        .set('X-Auth-Transport', 'body')
        .expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const second = refreshCookieOf(res)!;
      expect(second.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
      expect(second.value).not.toBe(first);
      await withCookie('/auth/refresh', second.value).expect(200);
    });

    it('sign-in with a refresh cookie and X-Auth-Transport: body still sets the new token in the cookie', async () => {
      const old = await signInWithCookie();

      const res = await signIn({ email: ana.email, password: ana.password })
        .set('Cookie', `refresh_token=${encodeURIComponent(old)}`)
        .set('X-Auth-Transport', 'body')
        .expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const issued = refreshCookieOf(res)!;
      expect(issued.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
      expect(issued.value).not.toBe(old);
      await withCookie('/auth/refresh', issued.value).expect(200);
    });

    it('change-password with a refresh cookie and X-Auth-Transport: body still sets the new token in the cookie', async () => {
      const { signUp: signUpAndIn } = e2eHelpers(() => ({ app, db }));
      const fay = await signUpAndIn('fay_pw');
      const old = refreshCookieOf(
        await signIn({ email: fay.email, password: 'secret-123' }).expect(200),
      )!.value;

      const res = await request(app.getHttpServer())
        .post('/auth/change-password')
        .set('Authorization', `Bearer ${fay.token}`)
        .set('Cookie', `refresh_token=${encodeURIComponent(old)}`)
        .set('X-Auth-Transport', 'body')
        .send({ currentPassword: 'secret-123', newPassword: 'new-secret-456' })
        .expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const issued = refreshCookieOf(res)!;
      expect(issued.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
      expect(issued.value).not.toBe(old);
      await withCookie('/auth/refresh', issued.value).expect(200);
    });

    it('uses the cookie over a body token: a bad cookie is 401 and the body token stays valid', async () => {
      const { refreshToken } = (
        await signIn({ email: ana.email, password: ana.password })
          .set('X-Auth-Transport', 'body')
          .expect(200)
      ).body as { refreshToken: string };

      const res = await withCookie('/auth/refresh', 'not-a-refresh-token')
        .send({ refreshToken })
        .expect(401);

      expect(res.body).toEqual({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Refresh token invalid',
      });
      expect(refreshCookieOf(res)).toEqual(CLEARED_COOKIE);
      await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('X-Auth-Transport', 'body')
        .send({ refreshToken })
        .expect(200);
    });

    it('signs out with the cookie: 204, the cookie cleared and the token dead', async () => {
      const cookie = await signInWithCookie();

      const res = await withCookie('/auth/sign-out', cookie).expect(204);

      expect(refreshCookieOf(res)).toEqual(CLEARED_COOKIE);
      await withCookie('/auth/refresh', cookie).expect(401);
    });

    it('sign-out-all clears the cookie and kills it', async () => {
      const cookie = await signInWithCookie();
      const { accessToken } = (
        await signIn({ email: ana.email, password: ana.password }).expect(200)
      ).body;

      const res = await withCookie('/auth/sign-out-all', cookie)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      expect(refreshCookieOf(res)).toEqual(CLEARED_COOKIE);
      await withCookie('/auth/refresh', cookie).expect(401);
    });

    it('change-password answers the access token and sets the cookie, or the body with X-Auth-Transport: body', async () => {
      const { signUp: signUpAndIn } = e2eHelpers(() => ({ app, db }));
      const dan = await signUpAndIn('dan_pw');
      const changePassword = (token: string, from: string, to: string) =>
        request(app.getHttpServer())
          .post('/auth/change-password')
          .set('Authorization', `Bearer ${token}`)
          .send({ currentPassword: from, newPassword: to });

      const res = await changePassword(
        dan.token,
        'secret-123',
        'new-secret-456',
      ).expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const cookie = refreshCookieOf(res)!;
      expect(cookie.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
      await withCookie('/auth/refresh', cookie.value).expect(200);

      const body = await changePassword(
        res.body.accessToken,
        'new-secret-456',
        'other-secret-789',
      )
        .set('X-Auth-Transport', 'body')
        .expect(200);
      expect(Object.keys(body.body).sort()).toEqual([
        'accessToken',
        'expiresIn',
        'refreshToken',
      ]);
      expect(body.headers['set-cookie']).toBeUndefined();
    });

    it('change-email/confirm answers the access token and sets the cookie', async () => {
      const { signUp: signUpAndIn } = e2eHelpers(() => ({ app, db }));
      const eva = await signUpAndIn('eva_mail');
      const asEva = (path: string, body: object) =>
        request(app.getHttpServer())
          .post(path)
          .set('Authorization', `Bearer ${eva.token}`)
          .send(body);
      await asEva('/auth/change-email', {
        newEmail: 'eva.new@example.com',
        currentPassword: 'secret-123',
      }).expect(202);
      const token = mailbox
        .assertSent({ to: 'eva.new@example.com' })
        .link('/change-email')
        .searchParams.get('token')!;

      const res = await asEva('/auth/change-email/confirm', { token }).expect(
        200,
      );

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      const cookie = refreshCookieOf(res)!;
      expect(cookie.attributes).toEqual(REFRESH_COOKIE_ATTRIBUTES);
      await withCookie('/auth/refresh', cookie.value).expect(200);
    });
  });

  // frontend-readiness L19 (T4 advisory R1-001): a cross-site page must not
  // plant its own refresh token in the victim's cookie (login CSRF).
  describe('issuing the refresh_token cookie from another Origin', () => {
    const { signUp: signUpAndIn } = e2eHelpers(() => ({ app, db }));
    const EVIL = 'http://evil.test';
    const ORIGIN_NOT_ALLOWED = {
      statusCode: 403,
      error: 'Forbidden',
      message: 'Origin not allowed to use the refresh_token cookie',
      code: 'origin_not_allowed',
    };
    const post = (path: string, body: object, origin?: string) => {
      const req = request(app.getHttpServer()).post(path);
      return (origin ? req.set('Origin', origin) : req).send(body);
    };
    const userRow = async (id: string) =>
      (
        await db
          .select({
            email: users.email,
            password: users.password,
            tokenVersion: users.tokenVersion,
          })
          .from(users)
          .where(eq(users.id, id))
      )[0];
    const bodyTokens = async (email: string) =>
      (
        await signIn({ email, password: 'secret-123' })
          .set('X-Auth-Transport', 'body')
          .expect(200)
      ).body as { accessToken: string; refreshToken: string };

    it('sign-in answers 403 origin_not_allowed, issuing nothing', async () => {
      const before = await refreshTokenRows();

      const res = await post(
        '/auth/sign-in',
        { email: ana.email, password: ana.password },
        EVIL,
      ).expect(403);

      expect(res.body).toEqual(ORIGIN_NOT_ALLOWED);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await refreshTokenRows()).toBe(before);
    });

    it('refresh with a body token answers 403, rotating nothing: the token still works', async () => {
      const { refreshToken } = await bodyTokens(ana.email);
      const before = await refreshTokenRows();

      const res = await post('/auth/refresh', { refreshToken }, EVIL).expect(
        403,
      );

      expect(res.body).toEqual(ORIGIN_NOT_ALLOWED);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await refreshTokenRows()).toBe(before);
      await post('/auth/refresh', { refreshToken })
        .set('X-Auth-Transport', 'body')
        .expect(200);
    });

    it('change-password answers 403, changing nothing', async () => {
      const fay = await signUpAndIn('fay_origin');
      const stored = await userRow(fay.id);
      const before = await refreshTokenRows();

      const res = await post(
        '/auth/change-password',
        { currentPassword: 'secret-123', newPassword: 'new-secret-456' },
        EVIL,
      )
        .set('Authorization', `Bearer ${fay.token}`)
        .expect(403);

      expect(res.body).toEqual(ORIGIN_NOT_ALLOWED);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await userRow(fay.id)).toEqual(stored);
      expect(await refreshTokenRows()).toBe(before);
      await me().set('Authorization', `Bearer ${fay.token}`).expect(200);
    });

    it('change-email/confirm answers 403, changing nothing: the link still works', async () => {
      const gus = await signUpAndIn('gus_origin');
      const asGus = (path: string, body: object, origin?: string) =>
        post(path, body, origin).set('Authorization', `Bearer ${gus.token}`);
      await asGus('/auth/change-email', {
        newEmail: 'gus.new@example.com',
        currentPassword: 'secret-123',
      }).expect(202);
      const token = mailbox
        .assertSent({ to: 'gus.new@example.com' })
        .link('/change-email')
        .searchParams.get('token')!;
      const stored = await userRow(gus.id);
      const before = await refreshTokenRows();

      const res = await asGus(
        '/auth/change-email/confirm',
        { token },
        EVIL,
      ).expect(403);

      expect(res.body).toEqual(ORIGIN_NOT_ALLOWED);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await userRow(gus.id)).toEqual(stored);
      expect(await refreshTokenRows()).toBe(before);
      await asGus('/auth/change-email/confirm', { token }).expect(200);
    });

    it.each([
      ['an Origin in CORS_ORIGINS', 'http://front.test'],
      ['no Origin', undefined],
    ])('sign-in and refresh set the cookie with %s', async (_case, origin) => {
      const signedIn = await post(
        '/auth/sign-in',
        { email: ana.email, password: ana.password },
        origin,
      ).expect(200);
      const { refreshToken } = await bodyTokens(ana.email);

      const refreshed = await post(
        '/auth/refresh',
        { refreshToken },
        origin,
      ).expect(200);

      for (const res of [signedIn, refreshed]) {
        expect(res.body).toEqual({
          accessToken: expect.any(String),
          expiresIn: 900,
        });
        expect(refreshCookieOf(res)!.attributes).toEqual(
          REFRESH_COOKIE_ATTRIBUTES,
        );
      }
    });

    it('with X-Auth-Transport: body still answers any Origin, in the body and with no cookie', async () => {
      const hal = await signUpAndIn('hal_origin');

      const signedIn = await post(
        '/auth/sign-in',
        { email: hal.email, password: 'secret-123' },
        EVIL,
      )
        .set('X-Auth-Transport', 'body')
        .expect(200);
      const changed = await post(
        '/auth/change-password',
        { currentPassword: 'secret-123', newPassword: 'new-secret-456' },
        EVIL,
      )
        .set('Authorization', `Bearer ${hal.token}`)
        .set('X-Auth-Transport', 'body')
        .expect(200);

      for (const res of [signedIn, changed]) {
        expect(Object.keys(res.body).sort()).toEqual([
          'accessToken',
          'expiresIn',
          'refreshToken',
        ]);
        expect(res.headers['set-cookie']).toBeUndefined();
      }
    });
  });

  // frontend-readiness L19: the API reads only JSON bodies (and multipart
  // uploads), so a plain cross-site HTML form cannot post to it.
  describe('a urlencoded body', () => {
    // No parser reads the body, so validation sees no fields at all.
    const URLENCODED_SIGN_IN = {
      statusCode: 400,
      error: 'Bad Request',
      message: [
        'email must be an email',
        'password must be shorter than or equal to 128 characters',
        'password should not be empty',
        'password must be a string',
      ],
    };

    it('does not sign in: the form fields are never read', async () => {
      const before = await refreshTokenRows();

      const res = await request(app.getHttpServer())
        .post('/auth/sign-in')
        .type('form')
        .send({ email: ana.email, password: ana.password });

      expect({ status: res.status, body: res.body }).toEqual({
        status: 400,
        body: URLENCODED_SIGN_IN,
      });
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await refreshTokenRows()).toBe(before);
    });

    it('the same credentials as JSON sign in', async () => {
      await request(app.getHttpServer())
        .post('/auth/sign-in')
        .type('json')
        .send({ email: ana.email, password: ana.password })
        .expect(200);
    });
  });

  // Clients without cookies (mobile, CLI) send X-Auth-Transport: body.
  describe('POST /auth/refresh and /auth/sign-out with the token in the body', () => {
    const refresh = (refreshToken: string) =>
      request(app.getHttpServer())
        .post('/auth/refresh')
        .set('X-Auth-Transport', 'body')
        .send({ refreshToken });
    const signOut = (refreshToken: string) =>
      request(app.getHttpServer())
        .post('/auth/sign-out')
        .send({ refreshToken });
    const signInAna = async () =>
      (
        await signIn({ email: ana.email, password: ana.password })
          .set('X-Auth-Transport', 'body')
          .expect(200)
      ).body as { accessToken: string; refreshToken: string };

    it('returns the new pair in the body and sets no cookie', async () => {
      const first = await signInAna();

      const res = await refresh(first.refreshToken).expect(200);

      expect(Object.keys(res.body).sort()).toEqual([
        'accessToken',
        'expiresIn',
        'refreshToken',
      ]);
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('needs no allowed Origin: the cookie is what a browser sends by itself', async () => {
      const { refreshToken } = await signInAna();

      await refresh(refreshToken).set('Origin', 'http://evil.test').expect(200);
    });

    it('without X-Auth-Transport moves the new refresh token to the cookie', async () => {
      const { refreshToken } = await signInAna();

      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refreshToken })
        .expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: 900,
      });
      expect(refreshCookieOf(res)!.attributes).toEqual(
        REFRESH_COOKIE_ATTRIBUTES,
      );
    });

    it('exchanges a refresh token for a new pair that works', async () => {
      const first = await signInAna();

      const res = await refresh(first.refreshToken).expect(200);

      expect(res.body.refreshToken).not.toBe(first.refreshToken);
      await me()
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
    });

    it('revokes the whole sign-in when a used refresh token comes back', async () => {
      const first = await signInAna();
      const second = (await refresh(first.refreshToken).expect(200)).body;

      // The first token again: someone else holds a copy.
      await refresh(first.refreshToken).expect(401);
      // So the legitimate client's newer token stops working too.
      await refresh(second.refreshToken).expect(401);
    });

    it('signs out: the refresh token no longer works', async () => {
      const { refreshToken } = await signInAna();

      await signOut(refreshToken).expect(204);
      await refresh(refreshToken).expect(401);
    });

    it('answers unknown tokens without revealing anything', async () => {
      await refresh('not-a-refresh-token').expect(401);
      await signOut('not-a-refresh-token').expect(204);
      await refresh('').expect(400);
    });

    it('keeps the other sign-ins of the user working', async () => {
      const phone = await signInAna();
      const laptop = await signInAna();

      await signOut(phone.refreshToken).expect(204);
      await refresh(laptop.refreshToken).expect(200);
    });
  });
});
