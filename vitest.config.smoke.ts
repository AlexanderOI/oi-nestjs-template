import { defineConfig } from 'vitest/config';

// Opt-in (bun run test:smoke): the real app against the Redis at REDIS_URL.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: [
      { find: /^#\/(.*)$/, replacement: `${import.meta.dirname}/src/$1` },
    ],
  },
  test: {
    globals: true,
    root: './',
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
});
