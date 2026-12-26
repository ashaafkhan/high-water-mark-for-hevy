// The whole path: built page, real functions, mock Hevy. What a visitor sees, and what stays in the browser and on the host.
import type { Page } from '@playwright/test';
import { FIXTURE_NOW, lifterNames, type LifterName } from '../fixtures/lifters';
import { connect, expect, h1, noOverflow, PRIVATE, settled, test } from './site';

const DAY = 86_400_000;

/** Everything this site has stored in the browser, apart from the plain choices of unit and theme. */
async function stored(page: Page): Promise<{ local: string[]; history: number; session: boolean }> {
  const inPage = await page.evaluate(async () => {
    const history = await new Promise<number>((done, fail) => {
      const request = indexedDB.open('tidemark');
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('history')) { db.close(); return done(0); }
        const count = db.transaction('history').objectStore('history').count();
        count.onsuccess = () => { db.close(); done(count.result); };
      };
    });
    return { local: Object.keys(localStorage).filter(k => !['hwm.units', 'hwm.theme', 'hwm.intro'].includes(k)), history };
  });
  const cookies = await page.context().cookies();
  return { ...inPage, session: cookies.some(c => c.name === '__Host-tidemark') };
}
const NOTHING = { local: [], history: 0, session: false };

/** The first set in the open lift's own list, hidden through the page. */
async function hideASet(page: Page): Promise<void> {
  // One step away and back again is the hardest set of last time.
  await page.getByRole('button', { name: 'More reps', exact: true }).click();
  await page.getByRole('button', { name: 'Fewer reps', exact: true }).click();
  await page.locator('.spot-sets summary').click();
  await page.locator('.spot-sets').getByRole('button').first().click();
  await expect(page.getByRole('button', { name: 'Put it back' })).toBeVisible();
}

test('the sample, from the first page to a poster', async ({ page, hevyFor }) => {
  await hevyFor('empty');
  await page.goto('/');
  await settled(page);
  await expect(page.locator('canvas.map')).toBeVisible();
  await page.getByRole('link', { name: 'Explore the sample' }).click();
  await expect(h1(page)).toContainText('Triceps Rope Pushdown: 40 kg × 20 for the first time.');
  await page.locator('.log-row summary').first().click();
  await page.getByRole('link', { name: 'All lifts' }).click();
  await expect(h1(page)).toContainText(/lifts done lately/);
  await page.locator('.tile a').first().click();
  await expect(page).toHaveURL(/\/sample\/lifts\/[a-z-]+$/);
  await page.getByRole('button', { name: 'Play the timeline' }).click();
  await expect(page.locator('.strip-date')).toHaveText(/202[45]/);
  await page.getByRole('button', { name: 'Pause the timeline' }).click();
  await page.getByRole('button', { name: 'Make a poster' }).click();
  await expect(page.locator('.poster-view img')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'How it works' }).click();
  await expect(h1(page)).toHaveText('How it works');
  await page.getByRole('link', { name: 'Your data' }).first().click();
  await expect(page.locator('main')).toContainText('none of your data here');
});

const DIRECT: [string, string | RegExp][] = [
  ['/', /A map of how far/], ['/sample', /for the first time/], ['/sample/session', /for the first time/], ['/sample/lifts', /^17 of 19 lifts done lately\.$/],
  ['/sample/lifts?on=2025-11-20', /^None of 19 lifts done lately\.$/], ['/sample/lifts/lat-pulldown-cable', /Lat Pulldown/],
  ['/sample/lifts/lat-pulldown-cable?on=2025-06-01', /Lat Pulldown/], ['/sample/how', /How it works/], ['/sample/data', /Your data/],
  ['/how', /How it works/], ['/data', /Your data/], ['/privacy', /Privacy notice/],
  ['/nope', /No page/], ['/sample/nope', /No page/], ['/sample/lifts/nope', /No lift/], ['/sample/session/nope', /No session/], ['/lifts/typed-by-hand', /No page/],
];
test('every address opens directly and after a reload', async ({ page, hevyFor, unknown }) => {
  unknown.add('/nope').add('/lifts/typed-by-hand');
  await hevyFor('empty');
  for (const [path, words] of DIRECT) {
    await page.goto(path);
    await settled(page);
    await expect(h1(page), path).toHaveText(words);
    await noOverflow(page);
  }
  await page.reload();
  await expect(h1(page)).toHaveText(/No page/);
  await page.goto('/sample/lifts?on=2025-11-20');
  await expect(page.locator('.latest')).toHaveText(/^Last session 17.Oct.2025\. Every mark stands\.$/);
});

test('for a connected account, last time links to its session without the host seeing which', async ({ page, site, hevyFor }) => {
  await hevyFor('fortyNoEffort');
  await connect(page);
  await page.getByRole('link', { name: 'All lifts' }).click();
  site.requested.length = 0;
  const outside: string[] = [];
  page.on('request', r => outside.push(r.url()));
  // A lift done in the latest session needs no id in its address, so several lifts are opened.
  const tiles = page.locator('.tile a');
  const count = await tiles.count();
  let opened = 0;
  for (let n = 0; n < Math.min(count, 6); n++) {
    await tiles.nth(n).click();
    const lift = (await h1(page).textContent())!;
    const here = page.url();
    const link = page.locator('.last-time a');
    await expect(link).toHaveAttribute('href', /^\/session(#fortyNoEffort-\d+)?$/);
    if ((await link.getAttribute('href'))!.includes('#')) opened++;
    await link.click();
    await expect(page.locator('main')).toContainText(lift);
    await page.reload();
    await expect(page.locator('main')).toContainText(lift);
    await page.goBack();
    await expect(page).toHaveURL(here);
    await expect(h1(page)).toHaveText(lift);
    await page.goBack();
    await expect(tiles).toHaveCount(count);
  }
  expect(opened).toBeGreaterThan(0);
  expect(site.requested.length).toBeGreaterThan(0);
  // `since` is when this browser last asked Hevy for changes, not a day of training.
  for (const address of [...site.requested, ...outside.map(url => new URL(url)).map(url => url.pathname + url.search)].map(a => a.replace(/(\/api\/events\?)since=[^&]+/, '$1'))) {
    expect(address).not.toMatch(/fortyNoEffort|[?&]on=|\d{4}-\d\d-\d\d|\/session\/|\/lifts\//);
    if (!address.startsWith('/api/')) expect(address).not.toMatch(/\?/);
  }
});

test('a signed-out visitor is sent from private addresses to the first page', async ({ page, hevyFor }) => {
  await hevyFor('empty');
  for (const path of ['/session', '/lifts', '/lifts#bench-press-barbell', '/session#some-id']) {
    await page.goto(path);
    await expect(page, path).toHaveURL('/');
  }
});

test('connects, and the host never sees a workout, a lift or a training date in an address', async ({ page, site, hevyFor }) => {
  await hevyFor('fortyNoEffort');
  site.requested.length = 0;
  const bodies: Promise<string>[] = [];
  page.on('response', r => { if (/\/api\/(session|count|workouts|events)/.test(r.url())) bodies.push(r.text().catch(() => '')); });
  await connect(page);
  await expect(h1(page)).toContainText('kg');
  const latest = await h1(page).textContent();

  await page.getByRole('link', { name: 'Session before' }).click();
  await expect(page).toHaveURL(/\/session#fortyNoEffort-\d+$/);
  await page.reload();
  await expect(page.locator('.kicker')).toBeVisible();
  await expect(h1(page)).not.toHaveText(latest!);
  await page.getByRole('link', { name: 'All lifts' }).click();
  await page.getByRole('slider').focus();
  await page.keyboard.press('PageDown');
  await expect(page).toHaveURL(/\/lifts#\?on=\d{4}-\d\d-\d\d$/);
  const day = await page.locator('.strip-date').textContent();
  await page.locator('.tile a').first().click();
  await expect(page).toHaveURL(/\/lifts#[a-z-]+\?on=\d{4}-\d\d-\d\d$/);
  await expect(page.locator('.strip-date')).toHaveText(day!);
  const title = await h1(page).textContent();
  await page.reload();
  await expect(h1(page)).toHaveText(title!);
  await expect(page.locator('.strip-date')).toHaveText(day!);
  await page.goBack();
  await expect(h1(page)).toContainText(/lately|stands/);
  await page.goForward();
  await expect(h1(page)).toHaveText(title!);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/\/session#fortyNoEffort-\d+$/);

  for (const address of site.requested) {
    expect(address).not.toMatch(/fortyNoEffort|[?&]on=|\/session\/|\/lifts\//);
    if (!address.startsWith('/api/')) expect(address).not.toMatch(/\?(?!connect)/);
  }
  const received = (await Promise.all(bodies)).join('');
  expect(received).toContain('fortyNoEffort-0040');
  expect(received).not.toContain(PRIVATE);
  expect(received).not.toMatch(/access-|refresh-|profile_pic|user_id/);
});

test('declining at Hevy saves nothing and says so', async ({ page, hevyFor }) => {
  const mock = await hevyFor('fiveWorkouts');
  mock.deny = true;
  await page.goto('/');
  await page.getByRole('button', { name: 'Connect Hevy' }).click();
  await expect(page.locator('.notice')).toContainText('You chose not to connect');
  await expect(page).toHaveURL('/');
  expect(await stored(page)).toEqual(NOTHING);
});

test('a login that fails says so', async ({ page, hevyFor }) => {
  await hevyFor('fiveWorkouts');
  await page.goto('/api/callback?code=made-up&state=made-up');
  await expect(page.locator('.notice')).toContainText('did not finish');
  expect(await stored(page)).toEqual(NOTHING);
});

test('disconnecting clears the history, the hidden sets and the cookie, in every tab', async ({ page, context, hevyFor }) => {
  await hevyFor('fortyNoEffort');
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await hideASet(page);
  await connect(page);
  await page.goto('/lifts');
  await page.locator('.tile a').first().click();
  await hideASet(page);
  expect(await stored(page)).toEqual({ local: expect.arrayContaining(['hwm.sets', 'hwm.sets.sample']), history: 1, session: true });

  const lift = await context.newPage();
  await lift.goto('/session');
  await expect(lift.locator('.lead')).toBeVisible();
  const sample = await context.newPage();
  await sample.goto('/sample/lifts/lat-pulldown-cable');
  await settled(sample);

  await page.getByRole('link', { name: 'Your data' }).click();
  await expect(page.locator('main')).toContainText('mock_lifter');
  await page.getByRole('button', { name: 'Disconnect and delete' }).click();
  await page.getByRole('button', { name: 'Yes, disconnect and delete' }).click();
  await expect(page.locator('.notice')).toContainText('Disconnected');
  await expect(lift.locator('.notice')).toContainText('Disconnected');
  expect(await stored(page)).toEqual(NOTHING);

  // The open sample tab must not write its old choices back.
  await settled(sample);
  await hideASet(sample);
  const record = await sample.evaluate(() => JSON.parse(localStorage.getItem('hwm.sets.sample')!) as { hidden: string[] });
  expect(record.hidden).toHaveLength(1);
  await page.goto('/session');
  await expect(page).toHaveURL('/');
});

test('a disconnect that cannot reach the server says so, and still empties this browser', async ({ page, site, hevyFor }) => {
  await hevyFor('fiveWorkouts');
  await connect(page);
  await page.goto('/data');
  await page.getByRole('button', { name: 'Disconnect and delete' }).click();
  site.down = true;
  await page.getByRole('button', { name: 'Yes, disconnect and delete' }).click();
  await expect(page.locator('.notice')).toContainText('This did not finish');
  expect(await stored(page)).toEqual({ local: ['hwm.disconnect'], history: 0, session: true });
  site.down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.notice')).toContainText('Disconnected');
  expect(await stored(page)).toEqual(NOTHING);
});

test('a disconnect that did not finish is finished at the next opening, and never signs in again by itself', async ({ page, site, hevyFor }) => {
  await hevyFor('fiveWorkouts');
  await connect(page);
  await page.goto('/data');
  await page.getByRole('button', { name: 'Disconnect and delete' }).click();
  site.down = true;
  await page.getByRole('button', { name: 'Yes, disconnect and delete' }).click();
  await expect(page.locator('.notice')).toContainText('This did not finish');
  site.down = false;
  await page.goto('/session');
  await expect(page).toHaveURL('/');
  await expect(page.locator('.notice')).toContainText('Disconnected');
  expect(await stored(page)).toEqual(NOTHING);
});

test('access removed at Hevy is noticed in the sample too', async ({ page, hevyFor }) => {
  const mock = await hevyFor('fiveWorkouts');
  await connect(page);
  mock.revoke();
  await page.goto('/sample/session');
  await expect.poll(() => stored(page)).toEqual(NOTHING);
  await expect(page).toHaveURL('/sample/session');
});

test('closing the app to connections is noticed in the sample too', async ({ page, site, hevyFor }) => {
  await hevyFor('fiveWorkouts');
  await connect(page);
  site.open('closed');
  await page.goto('/sample/session');
  await expect.poll(() => stored(page)).toEqual(NOTHING);
});

test('access removed at Hevy clears everything at the next opening', async ({ page, hevyFor }) => {
  const mock = await hevyFor('fiveWorkouts');
  await connect(page);
  mock.revoke();
  await page.goto('/lifts');
  await expect(page.locator('.notice')).toContainText('has ended');
  await expect(page).toHaveURL('/');
  expect(await stored(page)).toEqual(NOTHING);
});

test('closing the app to connections clears everything at the next opening', async ({ page, site, hevyFor }) => {
  await hevyFor('fiveWorkouts');
  await connect(page);
  site.open('closed');
  await page.goto('/session');
  await expect(page.locator('.notice')).toContainText('has been closed');
  await expect(page.getByRole('button', { name: 'Connect Hevy' })).toHaveCount(0);
  expect(await stored(page)).toEqual(NOTHING);
});

test('an outage shows the saved copy with its date, and its 30 days keep running', async ({ page, site, context, hevyFor }) => {
  await hevyFor('fiveWorkouts');
  await connect(page);
  site.down = true;
  await context.clock.setFixedTime(FIXTURE_NOW + 20 * DAY);
  await page.reload();
  await expect(page.locator('.banner')).toContainText(/Saved copy. Last updated from Hevy on 2[45].Dec.2026/, { timeout: 30_000 });
  await expect(page.locator('.lead')).toBeVisible();
  expect(await stored(page)).toEqual({ local: ['hwm.sets'], history: 1, session: true });

  await context.clock.setFixedTime(FIXTURE_NOW + 31 * DAY);
  await page.reload();
  await expect(page).toHaveURL('/', { timeout: 30_000 });
  await expect(page.locator('.landing')).toContainText('not open yet');
  expect(await stored(page)).toEqual({ local: [], history: 0, session: true });
});

test('a limit from Hevy on a later visit shows the saved copy, not an error', async ({ page, context, hevyFor }) => {
  const mock = await hevyFor('fiveWorkouts');
  await connect(page);
  mock.rateLimited = true;
  await context.clock.setFixedTime(FIXTURE_NOW + DAY);
  await page.reload();
  await expect(page.locator('.banner')).toContainText('Saved copy', { timeout: 30_000 });
  await expect(page.locator('.lead')).toBeVisible();
});

test('an expired token is renewed without the visitor noticing', async ({ page, hevyFor }) => {
  const mock = await hevyFor('fiveWorkouts');
  await connect(page);
  mock.expireAccess();
  await page.reload();
  await expect(page.locator('.lead')).toBeVisible();
  await settled(page);
  // The saved copy is on the page before Hevy has been asked.
  await expect.poll(() => mock.refreshes).toBe(1);
  await expect(page.locator('.asking')).toBeEmpty();
  await expect(page.locator('.lead')).toBeVisible();
});

test('not open yet: the sample works and nothing offers to connect', async ({ page, site, hevyFor }) => {
  await hevyFor('empty');
  site.open('not-open');
  await page.goto('/');
  await expect(page.locator('.landing')).toContainText('Connecting a Hevy account is not open yet. The sample shows every map.');
  await expect(page.getByRole('button', { name: 'Connect Hevy' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Explore the sample' }).click();
  await page.locator('.banner').getByRole('link', { name: 'Start page' }).click();
  await expect(page).toHaveURL('/');
  await page.goto('/api/login');
  await expect(page.locator('.notice')).toContainText('not open right now');
});

test('on a phone the whole map, axis included, is above the timeline before anything is closed or scrolled', async ({ page, hevyFor }) => {
  await hevyFor('empty');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const map = (await page.locator('canvas.map').boundingBox())!;
  const strip = (await page.locator('.strip').boundingBox())!;
  expect(map.y + map.height).toBeLessThanOrEqual(strip.y);
});

test('a set hidden in another tab leaves the order of the lifts and the focus on it', async ({ page, context, hevyFor }) => {
  await hevyFor('empty');
  await page.goto('/sample/lifts');
  await settled(page);
  await page.locator('.order label', { hasText: 'Latest new ground' }).click();
  const chosen = page.getByRole('radio', { name: 'Latest new ground' });
  await expect(chosen).toBeFocused();
  await page.locator('.order').evaluate(el => { el.dataset.old = 'yes'; });
  const other = await context.newPage();
  await other.goto('/sample/lifts/lat-pulldown-cable');
  await settled(other);
  await hideASet(other);
  // The page was drawn again.
  await expect(page.locator('.order[data-old]')).toHaveCount(0);
  await expect(page.locator('.order')).toHaveCount(1);
  await expect(chosen).toBeChecked();
  await expect(chosen).toBeFocused();
});

test('an ordinary last session leads on to the latest new ground, and keeps its id from the host', async ({ page, site, hevyFor }) => {
  await hevyFor('ordinaryLast');
  await connect(page);
  await expect(page.locator('.log-new-ground')).toHaveCount(0);
  const line = page.locator('.latest-ground');
  await expect(line).toHaveText(/^Latest new ground: .+, [\d.]+.kg.×.\d+, on \d+.\w+.\d{4}\.$/);
  expect(await line.getAttribute('href')).toMatch(/^\/session#./);
  const [, lift, day] = /ground: (.+), [\d.]+.kg.×.\d+, on (.+)\.$/.exec((await line.textContent())!)!;
  await line.click();
  await expect(page).toHaveURL(/\/session#./);
  await expect(page.locator('.kicker')).toContainText(day!);
  await expect(h1(page)).toContainText(lift!);
  // An older session was asked for, so nothing leads away from it.
  await expect(line).toHaveCount(0);
  await page.getByRole('link', { name: 'Session before' }).click();
  await expect(line).toHaveCount(0);
  const id = decodeURIComponent(new URL(page.url()).hash.slice(1));
  expect(site.requested.filter(url => url.includes(id) || url.includes('ordinaryLast'))).toEqual([]);
});

test('a last session without a map leads to the latest one that has one', async ({ page, site, hevyFor }) => {
  await hevyFor('bodyweightLast');
  await connect(page);
  await expect(h1(page)).toHaveText('Nothing in this session goes on a map.');
  await expect(page.locator('.latest-ground')).toHaveCount(1);
  await page.getByRole('link', { name: 'Open the latest session with a map' }).click();
  await expect(page).toHaveURL(/\/session#./);
  await expect(page.locator('canvas.map').first()).toBeVisible();
  expect(site.requested.filter(url => url.includes('bodyweightLast'))).toEqual([]);
});

test('a history without a map leads to the sample', async ({ page, hevyFor }) => {
  await hevyFor('bodyweightOnly');
  await connect(page);
  await expect(page.getByRole('link', { name: 'Open the latest session with a map' })).toHaveCount(0);
  await expect(page.locator('.latest-ground')).toHaveCount(0);
  await page.getByRole('link', { name: 'See the sample' }).click();
  await expect(page).toHaveURL('/sample/session');
});

const SIZES = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];
/** What the first view of each lifter must say. Every other lifter gets a sentence about a set. */
const FIRST: Partial<Record<LifterName, RegExp>> = {
  empty: /No sessions in Hevy yet/, oneWorkout: /the heaviest set of its first day/, bodyweightOnly: /Nothing in this session goes on a map/, bodyweightLast: /Nothing in this session goes on a map/,
};
for (const viewport of SIZES) {
  test.describe(`${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });
    for (const lifter of lifterNames) {
      test(`lifter: ${lifter}`, async ({ page, hevyFor }) => {
        await hevyFor(lifter);
        await connect(page);
        await expect(h1(page)).toHaveText(FIRST[lifter] ?? /\S/);
        const check = async () => {
          await settled(page);
          await expect(h1(page)).toHaveCount(1);
          await noOverflow(page);
          expect(await page.locator('body').innerText()).not.toMatch(/undefined|NaN|\[object|Infinity|Invalid Date/);
          expect(await page.locator('main b, main img').count()).toBe(0);
        };
        await check();
        await page.goto('/lifts');
        await check();
        const tiles = page.locator('.tile a');
        const total = await tiles.count();
        for (const n of [0, total - 1].filter((n, i, all) => n < total && n >= 0 && all.indexOf(n) === i)) {
          await page.goto('/lifts');
          await settled(page);
          await tiles.nth(n).click();
          await expect(page.locator('canvas.map')).toBeVisible();
          const box = (await page.locator('canvas.map').boundingBox())!;
          // The first column, low down: ground that every mapped lift has reached.
          await page.locator('canvas.map').click({ position: { x: box.width * .2, y: box.height * .82 } });
          await expect(page.locator('.spot-title')).toBeVisible();
          await check();
        }
        await page.goto('/data');
        await expect(page.locator('main')).toContainText('mock_lifter');
        await check();
      });
    }
  });
}
