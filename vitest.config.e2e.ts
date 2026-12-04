import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    // `#/*` (package.json "imports") apunta a dist/ en ejecución; en los tests, a src/.
    alias: [{ find: /^#\/(.*)$/, replacement: `${import.meta.dirname}/src/$1` }],
  },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // El pool de pg conecta en la primera consulta: las rutas que no tocan la
    // base de datos no necesitan un PostgreSQL levantado.
    env: {
      DATABASE_URL:
        process.env.DATABASE_URL ??
        'postgres://postgres:postgres@localhost:5432/app',
      // Test-only key (HS256 needs 32+ bytes); real secrets live in .env.
      JWT_SECRET: 'test-secret-test-secret-test-secret!',
    },
  },
});
