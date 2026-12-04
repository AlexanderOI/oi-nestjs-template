import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// Request limits are off here (see rate-limit.e2e-spec.ts).
describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  const ana = {
    email: 'ana@example.com',
    username: 'ana',
    name: 'Ana',
    password: 'secret-123',
  };

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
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

    it('drops fields that are not in the DTO', async () => {
      const res = await signUp({
        ...ana,
        email: 'eve@example.com',
        username: 'eve',
        verified: true,
      }).expect(201);

      expect(res.body.verified).toBe(false);
    });
  });

  describe('POST /auth/sign-in', () => {
    it('returns an access token, with 200', async () => {
      const res = await signIn({
        email: ' ANA@example.com ',
        password: ana.password,
      }).expect(200);

      expect(res.body).toEqual({
        accessToken: expect.any(String),
        expiresIn: expect.any(Number),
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
});
