// Makes the preview picture of shared links from the public sample.
// Usage: node scripts/make-share.mjs [output file]
// Chat apps keep an old picture under its old name. After a change, give it a new name here and in src/app/pages.ts.
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const output = process.argv[2] ?? 'public/share-2.jpg';

const server = await createServer({ server: { port: 0, host: 'localhost' }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 210 }, deviceScaleFactor: 3, colorScheme: 'light' });
  await page.goto(new URL('scripts/share-card.html', server.resolvedUrls.local[0]).href);
  await page.waitForSelector('body[data-ready]');
  // The map is painted once more when its fonts arrive.
  await page.waitForTimeout(500);
  await page.screenshot({ path: output, type: 'jpeg', quality: 90 });
  console.log(output);
} finally {
  await browser.close();
  await server.close();
}
