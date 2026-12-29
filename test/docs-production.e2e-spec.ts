import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { createTestApp } from './support/test-app.js';

// AppModule validates the environment on import: vi.hoisted sets it first.
// Production needs the s3 driver; createTestApp replaces its disks in memory.
const previous = vi.hoisted(() => {
  const production: Record<string, string> = {
    NODE_ENV: 'production',
    STORAGE_DRIVER: 's3',
    S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
    S3_PUBLIC_BUCKET: 'app-public',
    S3_PRIVATE_BUCKET: 'app-private',
    S3_PUBLIC_URL: 'https://cdn.example.com',
    AWS_ACCESS_KEY_ID: 'r2-access-key',
    AWS_SECRET_ACCESS_KEY: 'r2-secret-key',
  };
  const values = Object.keys(production).map(
    (name) => [name, process.env[name]] as const,
  );
  Object.assign(process.env, production);
  return values;
});

describe('OpenAPI docs in production (e2e)', () => {
  let app: INestApplication<App>;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ app, close } = await createTestApp());
  });

  afterAll(async () => {
    await close();
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('does not serve the docs unless SWAGGER_ENABLED=true', async () => {
    await request(app.getHttpServer()).get('/docs-json').expect(404);
    await request(app.getHttpServer()).get('/docs').expect(404);
  });
});
