/**
 * The environment of the e2e project in vitest.config.ts. Every other variable
 * EnvironmentVariables declares with a default is pinned to that default by
 * test/setup-e2e.ts, so a developer's .env never changes what the suite sees.
 * A test that needs another value sets process.env before AppModule is
 * imported (vi.hoisted) and restores it afterwards.
 */
export const e2eEnv: Record<string, string> = {
  NODE_ENV: 'test',
  // pg connects lazily: tests that do not query need no running PostgreSQL.
  DATABASE_URL:
    process.env.DATABASE_URL ??
    'postgres://postgres:postgres@localhost:5432/app',
  JWT_SECRET: 'test-secret-test-secret-test-secret!',
  APP_URL: 'http://app.test',
  CORS_ORIGINS: 'http://front.test,http://admin.test',
  // No worker connects to Redis; createTestApp's `queues` are fakes.
  QUEUE_WORKERS: 'false',
  REDIS_URL: 'redis://localhost:6379',
  // Local disks sign their private URLs with it; createTestApp replaces the
  // disks with InMemoryDisks signed with the same key.
  STORAGE_SIGNING_KEY: 'test-storage-signing-key-0123456789abcdef',
  // The refresh_token cookie as in production: Secure, SameSite lax (the
  // default), no Domain.
  REFRESH_COOKIE_SECURE: 'true',
  // Optional without a default: empty is the same as unset.
  REFRESH_COOKIE_DOMAIN: '',
  TRUST_PROXY: '',
  S3_ENDPOINT: '',
  S3_PUBLIC_BUCKET: '',
  S3_PRIVATE_BUCKET: '',
  S3_PUBLIC_URL: '',
  AWS_ACCESS_KEY_ID: '',
  AWS_SECRET_ACCESS_KEY: '',
};
