import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: {
    tsconfigPaths: true,
    // `#/*` (package.json "imports") apunta a dist/ en ejecución; en los tests, a src/.
    alias: [{ find: /^#\/(.*)$/, replacement: `${import.meta.dirname}/src/$1` }],
  },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
  },
});
