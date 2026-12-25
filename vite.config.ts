import { defineConfig } from 'vitest/config';
import { pages } from './scripts/pages-plugin.ts';

export default defineConfig({
  plugins: [pages()],
  build: { target: 'es2022', sourcemap: true },
  test: { include: ['src/**/*.test.ts', 'api/**/*.test.ts', 'tests/**/*.test.ts'] },
});