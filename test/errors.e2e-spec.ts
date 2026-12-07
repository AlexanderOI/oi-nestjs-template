import { Controller, Get, type INestApplication, Logger } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// A route only this test mounts, failing with an error that is not an HttpException.
@Controller('probe')
class FailingController {
  @Public()
  @Get('crash')
  crash() {
    throw new Error('database password is hunter2');
  }
}

// Every error answers { statusCode, error, message, code? }.
describe('Error format (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, close } = await createTestApp({
      controllers: [FailingController],
    }));
  });

  afterAll(() => close());

  const ana = {
    email: 'ana@example.com',
    username: 'ana',
    name: 'Ana',
    password: 'secret-123',
  };
  const signUp = (body: object) =>
    request(app.getHttpServer()).post('/auth/sign-up').send(body);

  it('answers a missing token with code missing_credentials', async () => {
    const res = await request(app.getHttpServer()).get('/auth/me').expect(401);

    expect(res.body).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Unauthorized',
      code: 'missing_credentials',
    });
  });

  it('answers a wrong password without a code', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/sign-in')
      .send({ email: 'nobody@example.com', password: 'secret-123' })
      .expect(401);

    expect(res.body).toEqual({
      statusCode: 401,
      error: 'Unauthorized',
      message: 'Invalid email or password',
    });
  });

  it('keeps the validation messages as a list', async () => {
    const res = await signUp({ ...ana, email: 'not-an-email' }).expect(400);

    expect(res.body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: ['email must be an email'],
    });
  });

  it('answers a duplicate sign-up with 409', async () => {
    await signUp(ana).expect(201);

    const res = await signUp({ ...ana, username: 'other' }).expect(409);

    expect(res.body).toEqual({
      statusCode: 409,
      error: 'Conflict',
      message: 'Email or username already registered',
    });
  });

  it('answers an unexpected error with a generic 500 and logs it', async () => {
    const logged = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const res = await request(app.getHttpServer())
      .get('/probe/crash')
      .expect(500);

    expect(res.body).toEqual({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'Internal server error',
    });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});

describe('Unknown routes (e2e)', () => {
  it('answers 404 with the standard error body', async () => {
    const { app, close } = await createTestApp();
    try {
      const res = await request(app.getHttpServer())
        .get('/does-not-exist')
        .expect(404);
      expect(res.body).toEqual({
        statusCode: 404,
        error: 'Not Found',
        message: 'Cannot GET /does-not-exist',
      });
    } finally {
      await close();
    }
  });
});
