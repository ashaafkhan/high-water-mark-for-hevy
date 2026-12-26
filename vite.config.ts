import { defineConfig } from 'vitest/config';
import { pages } from './scripts/pages-plugin.ts';

export default defineConfig({
  plugins: [pages()],
  build: { target: 'es2022', sourcemap: true },
  // A guard against hanging, not a speed check: many tests recount a whole history by brute force.
  test: { include: ['src/**/*.test.ts', 'api/**/*.test.ts', 'tests/**/*.test.ts'], testTimeout: 30_000 },
});