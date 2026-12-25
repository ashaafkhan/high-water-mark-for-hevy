// Browser checks of the built site. `npm run e2e` builds first; `npm run shots` saves pictures of every view for review.
// Each worker starts its own server (site.ts), so there is nothing to start or stop by hand.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: '../../node_modules/.cache/hwm-e2e',
  timeout: 45_000,
  workers: 4,
  fullyParallel: true,
  reporter: 'line',
  use: { viewport: { width: 1280, height: 800 } },
  projects: [
    { name: 'checks', testMatch: '*.spec.ts' },
    { name: 'shots', testMatch: 'shots.ts' },
  ],
});
