import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// The environment is validated when AppModule is imported, so it has to be
// set before the imports: vi.hoisted runs first.
const previous = vi.hoisted(() => {
  const value = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  return value;
});

describe('OpenAPI docs in production (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
  });

  afterAll(async () => {
    await close();
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });

  it('does not serve the docs unless SWAGGER_ENABLED=true', async () => {
    await request(app.getHttpServer()).get('/docs-json').expect(404);
    await request(app.getHttpServer()).get('/docs').expect(404);
  });
});
