import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// CORS_ORIGINS for this suite comes from the e2e project in vitest.config.ts.
describe('configureApp (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
  });

  afterAll(() => close());

  it('allows a listed origin, with credentials', async () => {
    const res = await request(app.getHttpServer())
      .options('/auth/sign-in')
      .set('Origin', 'http://front.test')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(
      'http://front.test',
    );
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('gives no CORS headers to an origin that is not listed', async () => {
    const res = await request(app.getHttpServer())
      .options('/auth/sign-in')
      .set('Origin', 'http://evil.test')
      .set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('keeps idle connections longer than a load balancer does', () => {
    const server = app.getHttpServer() as unknown as {
      keepAliveTimeout: number;
      headersTimeout: number;
    };
    expect(server.keepAliveTimeout).toBe(65_000);
    expect(server.headersTimeout).toBe(66_000);
  });

  it('sends the helmet security headers', async () => {
    const res = await request(app.getHttpServer()).get('/auth/me');
    expect(res.status).toBe(401);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
