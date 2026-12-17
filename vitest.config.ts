import {
  defineConfig,
  type TestProjectInlineConfiguration,
} from 'vitest/config';
import { e2eEnv } from './test/support/e2e-env.js';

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
      STORAGE_SIGNING_KEY: 'test-storage-signing-key-0123456789abcdef',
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
          env: e2eEnv,
          setupFiles: ['test/setup-e2e.ts'],
          // Each file boots PGlite and the app in its beforeAll. With one worker
          // per core, every file boots at once and a boot takes ~15 s (over the
          // 10 s default); a quarter of the cores keeps it near 2-3 s and gives
          // the shortest run. The 30 s hook timeout is margin for slower machines.
          maxWorkers: '25%',
          hookTimeout: 30_000,
        },
      },
      ...(process.env.VITEST_SMOKE === '1' ? [smoke] : []),
    ],
  },
});
