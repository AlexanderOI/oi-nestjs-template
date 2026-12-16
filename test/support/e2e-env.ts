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
  // Optional without a default: empty is the same as unset.
  TRUST_PROXY: '',
};
