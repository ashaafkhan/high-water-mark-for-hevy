// Saves a labelled picture of every view and state, in both themes, at phone and laptop size. Run: npm run shots
// SHOTS_DIR sets the folder, SHOTS_ONLY keeps the views whose name matches a pattern, SHOTS_SIZES the sizes to take.
import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIXTURE_NOW, type LifterName } from '../fixtures/lifters';
import { connect, h1, expect, settled, test, type Site } from './site';

const OUT = process.env.SHOTS_DIR ?? join(tmpdir(), 'hwm-shots');
const ONLY = new RegExp(process.env.SHOTS_ONLY ?? '.');
const EVERY_SIZE = {
  phone: { width: 390, height: 844 }, small: { width: 360, height: 640 }, short: { width: 390, height: 664 }, tablet: { width: 768, height: 1024 },
  laptop: { width: 1280, height: 800 }, desk: { width: 1440, height: 900 },
};
const wanted = (process.env.SHOTS_SIZES ?? 'phone,laptop').split(',');
const SIZES = Object.fromEntries(Object.entries(EVERY_SIZE).filter(([size]) => wanted.includes(size)));
const LAT = '/sample/lifts/lat-pulldown-cable';

interface Shot {
  name: string;
  /** Signs in with this history first. */
  as?: LifterName;
  path: string;
  act?(page: Page, site: Site): Promise<void>;
  /** The whole page instead of the first screen. */
  full?: boolean;
}

const openLift = async (page: Page) => {
  await page.locator('.tile a').first().click();
  await expect(page.locator('canvas.map')).toBeVisible();
};
const pickSpot = async (page: Page) => {
  await page.getByRole('button', { name: 'Heavier', exact: true }).click();
  await page.evaluate(() => scrollTo(0, 0));
};
const button = (name: string | RegExp) => async (page: Page) => page.getByRole('button', { name }).click();

const SHOTS: Shot[] = [
  { name: 'landing', path: '/' },
  { name: 'landing-full', path: '/', full: true },
  { name: 'landing-denied', path: '/?connect=denied' },
  { name: 'landing-not-open', path: '/', async act(page, site) { site.open('not-open'); await page.reload(); await expect(page.locator('.landing')).toContainText('not open yet'); } },
  { name: 'landing-picked', path: '/', async act(page) { await expect(page.getByRole('button', { name: 'Connect Hevy' })).toBeEnabled(); await expect(page.locator('canvas.map')).toBeVisible(); const box = (await page.locator('canvas.map').boundingBox())!; await page.mouse.click(box.x + box.width * .55, box.y + box.height * .5); await expect(page.locator('.summary.answered')).toBeVisible(); } },
  { name: 'sample-session', path: '/sample/session' },
  { name: 'sample-session-full', path: '/sample/session', full: true, async act(page) { await page.locator('.log-row summary').first().click(); await page.locator('.how-to-read summary').click(); } },
  { name: 'sample-lift-sideways', path: LAT, async act(page) { await page.setViewportSize({ width: 844, height: 390 }); } },
  { name: 'sample-lifts-small', path: '/sample/lifts', async act(page) { await page.setViewportSize({ width: 320, height: 568 }); await page.reload(); await settled(page); } },
  { name: 'sample-lift-forced', path: LAT, async act(page) { await page.emulateMedia({ forcedColors: 'active' }); } },
  { name: 'sample-session-latest', path: '/sample/session', async act(page) { await page.getByRole('link', { name: /^Latest session/ }).click(); await expect(page.locator('.kicker')).toContainText('24'); } },
  { name: 'own-600-lifts-story', as: 'sixHundred', path: '/lifts', async act(page) { await page.locator('.story').evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { name: 'sample-lifts-trained', path: '/sample/lifts', async act(page) { await page.locator('.called').evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 70)); } },
  { name: 'sample-lifts-ground', path: '/sample/lifts', async act(page) { await page.locator('.order label', { hasText: 'Latest new ground' }).click(); await page.locator('.called').evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 70)); } },
  { name: 'sample-lifts-ground-end', path: '/sample/lifts', async act(page) { await page.locator('.order label', { hasText: 'Latest new ground' }).click(); await page.locator('.tiles-current .tile').last().evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { name: 'landing-notices', path: '/', async act(page) { await expect(page.getByRole('button', { name: 'Connect Hevy' })).toBeEnabled(); await settled(page); await page.getByText('What it notices').evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { name: 'sample-session-two-sets', path: '/sample/session/sample-0304', async act(page) { await page.locator('.log-new-ground').evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { name: 'sample-session-quiet', path: '/sample/session/sample-0574' },
  { name: 'sample-session-quiet-full', path: '/sample/session/sample-0574', full: true },
  { name: 'sample-session-typo', path: '/sample/session', async act(page) { const row = page.locator('.log-row', { hasText: 'Chest Press (Machine)' }); await row.evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { name: 'sample-session-typo-open', path: '/sample/session', async act(page) { const row = page.locator('.log-row', { hasText: 'Chest Press (Machine)' }); await row.locator('summary').click(); await row.evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { name: 'sample-session-return', path: '/sample/session', async act(page) { const id = await page.evaluate(async () => (await (await fetch('/sample.json')).json() as { id: string; start: string }[]).find(w => w.start.startsWith('2025-12-01'))!.id); await page.goto(`/sample/session/${id}`); await settled(page); } },
  { name: 'sample-lift-return', path: '/sample/lifts/lateral-raise-dumbbell?on=2025-12-05', async act(page) { await page.locator('.state').evaluate(el => el.scrollIntoView({ block: 'center' })); } },
  { name: 'sample-lift-typo', path: '/sample/lifts/chest-press-machine' },
  { name: 'poster-breaks', path: '/sample/lifts?on=2025-11-20', async act(page) { await button('Make a poster')(page); await expect(page.locator('.poster-view img')).toBeVisible({ timeout: 20_000 }); await page.getByRole('checkbox', { name: 'Show breaks in training' }).check(); await expect(page.locator('.poster-view img')).toHaveAttribute('alt', /45-day/, { timeout: 20_000 }); } },
  { name: 'poster-session', path: '/sample/session', async act(page) { await button('Make a poster of this session')(page); await expect(page.locator('.poster-view img')).toBeVisible({ timeout: 20_000 }); } },
  { name: 'sample-lifts', path: '/sample/lifts' },
  { name: 'sample-lifts-full', path: '/sample/lifts', full: true },
  { name: 'sample-lifts-break', path: '/sample/lifts?on=2025-11-20' },
  { name: 'sample-lift', path: LAT },
  { name: 'sample-lift-full', path: LAT, full: true, async act(page) { await page.locator('.how-to-read summary').click(); } },
  { name: 'sample-lift-rear', path: '/sample/lifts/rear-delt-reverse-fly-machine' },
  { name: 'sample-lift-dots', path: '/sample/lifts/leg-press-machine' },
  { name: 'sample-lift-long-name', path: '/sample/lifts/back-extension-weighted-hyperextension' },
  { name: 'sample-lift-picked', path: LAT, act: pickSpot },
  { name: 'sample-lift-two-line-summary', path: '/sample/lifts/preacher-curl-machine' },
  { name: 'sample-lift-text-200', path: LAT, full: true, async act(page) { await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; }); await page.waitForTimeout(300); } },
  { name: 'sample-lift-break', path: `${LAT}?on=2025-11-20` },
  { name: 'sample-lift-early', path: `${LAT}?on=2024-06-20` },
  { name: 'sample-lift-retired', path: '/sample/lifts', async act(page) { await page.locator('.tiles-retired summary').click(); await page.locator('.tiles-retired .tile a').first().click(); await expect(page.locator('canvas.map')).toBeVisible(); } },
  { name: 'sample-lift-pounds', path: LAT, act: button('lb, pounds') },
  { name: 'picker', path: LAT, act: button('Change lift') },
  { name: 'poster-lift', path: LAT, async act(page) { await button('Make a poster')(page); await expect(page.locator('.poster-view img')).toBeVisible({ timeout: 20_000 }); } },
  { name: 'poster-all', path: '/sample/lifts', async act(page) { await button('Make a poster')(page); await expect(page.locator('.poster-view img')).toBeVisible({ timeout: 20_000 }); } },
  { name: 'how', path: '/how', full: true },
  { name: 'privacy', path: '/privacy', full: true },
  { name: 'data-sample', path: '/sample/data' },
  { name: 'data-signed-out', path: '/data' },
  { name: 'missing', path: '/nope' },

  { name: 'own-0-session', as: 'empty', path: '/session' },
  { name: 'own-1-session', as: 'oneWorkout', path: '/session', full: true },
  { name: 'own-1-lifts', as: 'oneWorkout', path: '/lifts' },
  { name: 'own-1-lift', as: 'oneWorkout', path: '/lifts', act: openLift },
  { name: 'own-5-session', as: 'fiveWorkouts', path: '/session', full: true },
  { name: 'own-5-lifts', as: 'fiveWorkouts', path: '/lifts' },
  { name: 'own-5-lift', as: 'fiveWorkouts', path: '/lifts', act: openLift },
  { name: 'own-40-session', as: 'fortyNoEffort', path: '/session' },
  { name: 'own-40-lift', as: 'fortyNoEffort', path: '/lifts', act: openLift },
  { name: 'own-600-session', as: 'sixHundred', path: '/session' },
  { name: 'own-600-lifts', as: 'sixHundred', path: '/lifts' },
  { name: 'own-1500-lift', as: 'fifteenHundred', path: '/lifts', act: openLift },
  { name: 'own-bodyweight-session', as: 'bodyweightOnly', path: '/session' },
  { name: 'own-bodyweight-lifts', as: 'bodyweightOnly', path: '/lifts' },
  { name: 'own-ordinary-session', as: 'ordinaryLast', path: '/session' },
  { name: 'own-bodyweight-last', as: 'bodyweightLast', path: '/session' },
  { name: 'own-typo-lift', as: 'typos', path: '/lifts', async act(page) { await page.locator('.tile a', { hasText: 'Possible typo' }).first().click(); await expect(page.locator('.typo')).toBeVisible(); } },
  { name: 'own-long-break-lifts', as: 'sixMonthBreak', path: '/lifts' },
  { name: 'own-awkward-lifts', as: 'awkwardNames', path: '/lifts', full: true },
  { name: 'own-awkward-session', as: 'awkwardNames', path: '/session', full: true },
  { name: 'own-data', as: 'fortyNoEffort', path: '/data', full: true, act: button('Disconnect and delete') },
  { name: 'own-saved-copy', as: 'fortyNoEffort', path: '/session', async act(page, site) {
    site.down = true;
    await page.context().clock.setFixedTime(FIXTURE_NOW + 3 * 86_400_000);
    await page.reload();
    await expect(page.locator('.banner')).toContainText('Saved copy', { timeout: 30_000 });
  } },
  { name: 'loading', as: 'sixHundred', path: '/data', async act(page) {
    await page.evaluate(() => new Promise(done => { const r = indexedDB.open('tidemark'); r.onsuccess = () => { const t = r.result.transaction('history', 'readwrite'); t.objectStore('history').clear(); t.oncomplete = done; }; }));
    await page.route('**/api/workouts?page=26', () => { /* held for good */ });
    await page.goto('/session');
    await expect(page.locator('.load-text')).toContainText('280', { timeout: 10_000 });
    await page.waitForTimeout(400);
  } },
  { name: 'failed', path: '/', as: 'fiveWorkouts', async act(page) {
    await page.evaluate(() => new Promise(done => { const r = indexedDB.open('tidemark'); r.onsuccess = () => { const t = r.result.transaction('history', 'readwrite'); t.objectStore('history').clear(); t.oncomplete = done; }; }));
    await page.route('**/api/count', route => route.fulfill({ status: 502, json: {} }));
    await page.goto('/session');
    await expect(h1(page)).toContainText('could not be loaded', { timeout: 20_000 });
  } },
  { name: 'ended', path: '/session', as: 'fiveWorkouts', async act(page, site) { site.open('closed'); await page.reload(); await expect(page.locator('.notice')).toBeVisible(); } },
];

mkdirSync(OUT, { recursive: true });
for (const [size, viewport] of Object.entries(SIZES)) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${size} ${colorScheme}`, () => {
      test.use({ viewport, colorScheme, contextOptions: { reducedMotion: 'reduce' }, deviceScaleFactor: size === 'phone' ? 2 : 1 });
      for (const shot of SHOTS.filter(s => ONLY.test(s.name))) {
        test(shot.name, async ({ page, site, hevyFor, unknown }) => {
          unknown.add('/nope');
          await hevyFor(shot.as ?? 'empty');
          if (shot.as) await connect(page);
          await page.goto(shot.path);
          if (shot.name !== 'failed') await settled(page);
          await shot.act?.(page, site);
          await page.evaluate(() => document.fonts.ready);
          if (shot.full) {
            // Small maps are drawn as they come near the window, so the page is scrolled through once.
            await page.evaluate(async () => {
              for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise(done => setTimeout(done, 60)); }
              scrollTo(0, 0);
            });
          }
          await page.waitForTimeout(250);
          await page.screenshot({ path: join(OUT, `${shot.name}--${size}-${colorScheme === 'dark' ? 'night' : 'day'}.png`), fullPage: shot.full });
        });
      }
    });
  }
}
