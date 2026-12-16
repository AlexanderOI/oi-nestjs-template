import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { e2eHelpers, type TestApp } from './support/e2e-helpers.js';
import { createTestApp } from './support/test-app.js';

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let db: TestApp['db'];
  let close: () => Promise<void>;

  const ana = {
    email: 'ana@example.com',
    username: 'ana',
    name: 'Ana',
    password: 'secret-123',
  };

  beforeAll(async () => {
    ({ app, db, close } = await createTestApp());
  });

  afterAll(() => close());

  const signUp = (body: object) =>
    request(app.getHttpServer()).post('/auth/sign-up').send(body);
  const signIn = (body: object) =>
    request(app.getHttpServer()).post('/auth/sign-in').send(body);
  const me = () => request(app.getHttpServer()).get('/auth/me');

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
    it('returns an access token and a refresh token, with 200', async () => {
      const res = await signIn({
        email: ' ANA@example.com ',
        password: ana.password,
      }).expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: expect.any(Number),
        refreshToken: expect.any(String),
      });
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

  describe('POST /auth/refresh and /auth/sign-out', () => {
    const refresh = (refreshToken: string) =>
      request(app.getHttpServer()).post('/auth/refresh').send({ refreshToken });
    const signOut = (refreshToken: string) =>
      request(app.getHttpServer())
        .post('/auth/sign-out')
        .send({ refreshToken });
    const signInAna = async () =>
      (await signIn({ email: ana.email, password: ana.password }).expect(200))
        .body as { accessToken: string; refreshToken: string };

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
