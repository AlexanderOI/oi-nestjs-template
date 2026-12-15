import {
  defineConfig,
  type TestProjectInlineConfiguration,
} from 'vitest/config';

// Opt-in (bun run test:smoke sets VITEST_SMOKE=1): the real app against the
// Redis at REDIS_URL. Without it, a plain `vitest run` runs only unit and e2e.
const smoke: TestProjectInlineConfiguration = {
  extends: true,
  test: {
    name: 'smoke',
    include: ['test/**/*.smoke-spec.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      DATABASE_URL:
        process.env.DATABASE_URL ??
        'postgres://postgres:postgres@localhost:5432/app',
      JWT_SECRET: 'test-secret-test-secret-test-secret!',
      APP_URL: 'http://app.test',
      CORS_ORIGINS: 'http://front.test',
      QUEUE_WORKERS: 'true',
      REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    },
  },
};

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
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/unit/**/*.spec.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'e2e',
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
      },
      ...(process.env.VITEST_SMOKE === '1' ? [smoke] : []),
    ],
  },
});
