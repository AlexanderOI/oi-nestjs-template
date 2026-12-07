import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// Outside production the OpenAPI document is served without a token.
describe('OpenAPI docs (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
  });

  afterAll(() => close());

  it('serves the OpenAPI document at /docs-json, without a token', async () => {
    const res = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);

    expect(res.body.openapi).toEqual(expect.any(String));
    expect(res.body.paths).toHaveProperty('/auth/sign-in');
    expect(res.body.paths).toHaveProperty('/docs-json');
    expect(res.body.components.securitySchemes).toHaveProperty('bearer');
  });

  it('serves the Swagger UI at /docs', async () => {
    const res = await request(app.getHttpServer()).get('/docs').expect(200);

    expect(res.headers['content-type']).toMatch(/html/);
  });
});

describe('OpenAPI docs and the rate limit (e2e)', () => {
  // THROTTLE_LIMIT defaults to 100 per minute: go past it.
  it('is not counted by the rate limit', async () => {
    const { app, close } = await createTestApp({ rateLimit: true });
    try {
      for (let i = 0; i < 110; i++) {
        await request(app.getHttpServer()).get('/docs-json').expect(200);
      }
    } finally {
      await close();
    }
  });
});
