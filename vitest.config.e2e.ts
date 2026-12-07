import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    // package.json maps #/* to dist/; tests run against src/.
    alias: [
      { find: /^#\/(.*)$/, replacement: `${import.meta.dirname}/src/$1` },
    ],
  },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // pg connects lazily: tests that do not query need no running PostgreSQL.
    env: {
      DATABASE_URL:
        process.env.DATABASE_URL ??
        'postgres://postgres:postgres@localhost:5432/app',
      JWT_SECRET: 'test-secret-test-secret-test-secret!',
      APP_URL: 'http://app.test',
      CORS_ORIGINS: 'http://front.test,http://admin.test',
      // No worker connects to Redis; createTestApp's `queues` are fakes.
      QUEUE_WORKERS: 'false',
      REDIS_URL: 'redis://localhost:6379',
    },
  },
});
