// The app's behaviour with its own /api answers acted out, so that any answer can be tested. site.spec.ts uses the real ones.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { FIXTURE_NOW, lifters, type LifterName } from '../fixtures/lifters';
import { slug } from '../../src/app/router';
import { engine } from '../../src/engine';
import type { Workout } from '../../src/types';
import { expect, h1, noOverflow, settled, test } from './site';

type Hevy = { signedIn: boolean; open: boolean; workoutsStatus: number; username: string; dead: boolean; news: Workout[] };

/** Stands in for this app's own /api functions. */
async function hevy(page: Page, lifter: LifterName, change: Partial<Hevy> = {}): Promise<Hevy> {
  const state: Hevy = { signedIn: true, open: true, workoutsStatus: 200, username: 'ann', dead: false, news: [], ...change };
  const workouts = lifters[lifter]().reverse();
  await page.clock.setFixedTime(FIXTURE_NOW);
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (state.dead) return route.abort();
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname === '/api/session') return json(state.signedIn ? { mode: 'connected', username: state.username } : { mode: 'signed-out', connectOpen: state.open });
    if (url.pathname === '/api/logout') { state.signedIn = false; return json({ ok: true }); }
    if (!state.signedIn) return json({}, 401);
    if (state.workoutsStatus !== 200) return json({}, state.workoutsStatus);
    if (url.pathname === '/api/count') return json({ count: workouts.length + state.news.length });
    const n = Number(url.searchParams.get('page'));
    if (url.pathname === '/api/events') return json({ page: n, pageCount: 1, events: state.news.map(workout => ({ type: 'updated', workout })) });
    return json({ page: n, pageCount: Math.max(1, Math.ceil(workouts.length / 10)), workouts: workouts.slice((n - 1) * 10, n * 10) });
  });
  return state;
}

/** Links inside a sentence are exempt; everything else a thumb may hit is at least 44 px. */
async function bigTargets(page: Page) {
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, a, summary, input:not([type=radio]):not([type=checkbox])')]
    .filter(el => el.offsetParent !== null || el.closest('.strip'))
    .filter(el => !(el.matches('a') && el.closest('p, li') && el.parentElement!.textContent!.trim() !== el.textContent!.trim()))
    .filter(el => !el.closest('.skip, [hidden]'))
    .map(el => ({ text: el.textContent || el.getAttribute('aria-label'), box: el.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && (box.height < 43.5 || box.width < 24))
    .map(({ text, box }) => `${text}: ${box.width} x ${box.height}`));
  expect.soft(small, page.url()).toEqual([]);
}

const PAGES = ['/', '/sample/session', '/sample/lifts', '/sample/lifts/lat-pulldown-cable', '/sample/lifts/leg-press-machine?on=2025-11-10', '/sample/how', '/sample/data', '/data', '/privacy', '/nope'];

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 1280]) {
    test(`every page is accessible, ${scheme}, ${width} px`, async ({ page, unknown }) => {
      unknown.add('/nope');
      test.setTimeout(90_000);
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 700 });
      await hevy(page, 'empty', { signedIn: false });
      for (const path of PAGES) {
        await page.goto(path);
        await settled(page);
        await expect(h1(page)).toHaveCount(1);
        await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
        const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
        expect.soft(violations.map(v => `${path} ${v.id}: ${v.nodes.map(n => `${n.target} ${n.any[0]?.message ?? ''}`).join('; ')}`)).toEqual([]);
        await noOverflow(page);
        await bigTargets(page);
      }
    });
  }
}

test('moves between addresses, with back, focus and titles', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.getByRole('link', { name: 'Explore the sample' }).click();
  await expect(page).toHaveURL('/sample/session');
  await expect(h1(page)).toBeFocused();
  await expect(h1(page)).toContainText('Triceps Rope Pushdown: 40 kg × 20 for the first time.');
  await expect(page.locator('.banner')).toContainText('Sample');
  await page.getByRole('link', { name: 'Session before' }).click();
  await expect(page).toHaveURL(/\/sample\/session\/.+/);
  await page.getByRole('link', { name: 'All lifts' }).click();
  await expect(h1(page)).toHaveText('17 of 19 lifts done lately.');
  await expect(page.locator('.level')).toHaveText('8 matched or beat a best in the last 14 days.');
  await expect(page.locator('.latest')).toHaveText(/^Latest new ground: Triceps Rope Pushdown, 40.kg.×.20, on 21.Dec.2026\.$/);
  await page.locator('.tile a').nth(9).evaluate(el => el.scrollIntoView({ block: 'center' }));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);
  const y = await page.evaluate(() => scrollY);
  await page.locator('.tile a').nth(9).click();
  await expect(page).toHaveTitle(/ \| High Water Mark for Hevy$/);
  await expect(h1(page)).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL('/sample/lifts');
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(Math.round(y));
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL('/sample/session');
  await page.goBack();
  await expect(page).toHaveURL('/');
});

test('timeline: keys, dragging, address, break and play', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const range = page.getByRole('slider');
  const day = page.locator('.strip-date');
  await expect(day).toHaveText(/24.Dec.2026/);
  await range.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(day).toHaveText(/23.Dec.2026/);
  await expect(page).toHaveURL(/on=2026-12-23/);
  await page.keyboard.press('Home');
  await expect(day).toHaveText(/28.Feb.2024/);
  await page.keyboard.press('End');
  await expect(page).toHaveURL('/sample/lifts/lat-pulldown-cable');

  const line = (await page.locator('.tl-sea').boundingBox())!;
  await page.mouse.move(line.x + line.width - 2, line.y + 45);
  await page.mouse.down();
  await page.mouse.move(line.x + line.width / 2, line.y + 45, { steps: 6 });
  await page.mouse.up();
  await expect(day).toHaveText(/2025/);

  await page.getByRole('button', { name: /Show the break of 45.days/ }).click();
  await expect(page.locator('.strip-note')).toHaveText(/Day \d+ of a 45-day break/, { timeout: 5000 });
  await page.getByRole('button', { name: 'Pause the timeline' }).click();
  const stopped = await day.textContent();
  await page.waitForTimeout(300);
  await expect(day).toHaveText(stopped!);
  await expect(page.getByRole('button', { name: 'Play the timeline' })).toBeVisible();
  await page.reload();
  await expect(day).toHaveText(stopped!);
});

/** From last time's 50 kg × 15 to the heaviest set of the lat pulldown. */
async function pick70x6(page: Page) {
  for (let n = 0; n < 4; n++) await page.getByRole('button', { name: 'Heavier', exact: true }).click();
  for (let n = 0; n < 9; n++) await page.getByRole('button', { name: 'Fewer reps', exact: true }).click();
}

test('a spot can be read by click, by keys on the map and by the buttons', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const spot = page.locator('.look-up');
  await pick70x6(page);
  await expect(spot).toContainText(/70.kg.×.6/);
  await expect(spot).toContainText(/First reached 8.Jan.2026/);
  await page.getByRole('button', { name: 'More reps', exact: true }).click();
  await expect(spot).toContainText('Never done');
  await page.locator('canvas.map').focus();
  await page.keyboard.press('ArrowDown');
  await expect(spot).toContainText(/70.kg.×.6/);
  const box = (await page.locator('canvas.map').boundingBox())!;
  await page.mouse.click(box.x + box.width * .3, box.y + box.height * .6);
  await expect(spot).toContainText('Matched lately');
  await page.getByRole('button', { name: 'lb, pounds' }).click();
  await expect(spot).toContainText(/lb.×/);
  await page.getByText('The map as a table').click();
  await expect(page.getByRole('rowheader').first()).toHaveText(/lb/);
});

test('a set can be hidden, put back at once, or put back from Your data', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await pick70x6(page);
  await page.getByText('Show the 2 sets logged here').click();
  await page.locator('.spot-sets').getByRole('button').first().click();
  await expect(page.getByRole('button', { name: 'Put it back' })).toBeFocused();
  await expect(page.locator('.undo')).toContainText(/Hidden: Lat Pulldown \(Cable\), 70.kg.×.6 on/);
  await expect(page.locator('.spot-sets summary')).toHaveText('Show the set logged here');
  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect(page.locator('.spot-sets summary')).toHaveText('Show the 2 sets logged here');
  if (!await page.locator('.spot-sets').evaluate((d: HTMLDetailsElement) => d.open)) await page.locator('.spot-sets summary').click();
  await page.locator('.spot-sets').getByRole('button').first().click();
  await page.getByRole('link', { name: 'Your data' }).click();
  await page.getByRole('button', { name: /^Put back/ }).click();
  await expect(page.locator('main')).toContainText('None. Sets can be hidden');
});

test('the lift picker searches and returns focus', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await page.getByRole('button', { name: 'Change lift' }).click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Change lift' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('press leg');
  await expect(page.locator('.picker-count')).toHaveText(/lift/);
  await page.keyboard.press('Enter');
  await expect(h1(page)).toContainText('Leg Press');
  await expect(page.locator('dialog')).toHaveCount(0);
});

test('a poster is drawn under the live security policy', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await page.getByRole('button', { name: 'Make a poster' }).click();
  const image = page.locator('.poster-view img');
  await expect(image).toBeVisible({ timeout: 20_000 });
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalHeight / img.naturalWidth)).toBeCloseTo(16 / 9, 2);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save' }).click();
  expect((await download).suggestedFilename()).toBe('lat-pulldown-cable-2026-12-24-story.png');
});

const FIRST: [LifterName, RegExp][] = [
  ['empty', /No sessions in Hevy yet/], ['oneWorkout', /Squat \(Barbell\): 50.kg.×.6, the heaviest set of its first day/], ['fiveWorkouts', /./], ['fortyNoEffort', /kg/],
  ['bodyweightOnly', /Nothing in this session goes on a map/], ['awkwardNames', /./], ['sixHundred', /kg/], ['typos', /kg/],
];
for (const [name, words] of FIRST) {
  test(`connected: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 720 });
    await hevy(page, name);
    await page.goto('/');
    await settled(page);
    await expect(page).toHaveURL('/session');
    await expect(h1(page)).toHaveText(words);
    await noOverflow(page);
    await page.goto('/lifts');
    await settled(page);
    await noOverflow(page);
    if (await page.locator('.tile a').count()) {
      await page.locator('.tile a').first().click();
      await expect(page.locator('canvas.map')).toBeVisible();
      await noOverflow(page);
    }
    expect(await page.locator('main b, main img').count()).toBe(0);
  });
}

test('loading shows real progress', async ({ page }) => {
  await hevy(page, 'sixHundred');
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  await page.route('**/api/workouts?page=6', async route => { await held; await route.fallback(); });
  await page.goto('/session');
  const bar = page.getByRole('progressbar');
  await expect(bar).toHaveAttribute('aria-valuemax', '600');
  await expect(bar).toHaveAttribute('aria-valuenow', '80');
  await expect(page.locator('.load-text')).toHaveText(/80 of 600.sessions read/);
  release();
  await expect(h1(page)).toContainText('kg');
});

test('login: denied, failed, not open, ended', async ({ page }) => {
  const state = await hevy(page, 'fiveWorkouts', { signedIn: false });
  await page.goto('/?connect=denied');
  await expect(page.locator('.notice')).toContainText('You chose not to connect');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('button', { name: 'Connect Hevy' })).toBeEnabled();
  await expect(page.locator('.landing')).toContainText('Vercel');
  await page.goto('/?connect=failed');
  await expect(page.locator('.notice')).toContainText('did not finish');
  await page.goto('/?connect=busy');
  await expect(page.locator('.notice')).toContainText('try again in a few minutes');
  state.open = false;
  await page.goto('/');
  await expect(page.locator('.landing')).toContainText('not open yet. The sample shows every map.');
  await expect(page.getByRole('button', { name: 'Connect Hevy' })).toHaveCount(0);

  state.open = true;
  state.signedIn = true;
  await page.goto('/session');
  await expect(page.locator('.lead')).toBeVisible();
  state.signedIn = false;
  await page.goto('/lifts');
  await expect(page).toHaveURL('/');
  await expect(page.locator('.notice')).toContainText('has ended');
  expect(await page.evaluate(() => localStorage.getItem('hwm.sets'))).toBeNull();
});

test('disconnecting empties this browser, in every tab', async ({ page, context }) => {
  await hevy(page, 'fiveWorkouts');
  await page.goto('/data');
  await expect(page.locator('main')).toContainText('ann');
  const other = await context.newPage();
  await hevy(other, 'fiveWorkouts');
  await other.goto('/session');
  await expect(other.locator('.lead')).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect and delete' }).click();
  await page.getByRole('button', { name: 'Yes, disconnect and delete' }).click();
  await expect(page.locator('.notice')).toContainText('Disconnected');
  await expect(other.locator('.notice')).toContainText('Disconnected');
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test('offline: the saved copy opens, and a lost connection never signs out', async ({ page }) => {
  const state = await hevy(page, 'fiveWorkouts');
  await page.goto('/session');
  await expect(page.locator('.lead')).toBeVisible();
  state.dead = true;
  await page.clock.setFixedTime(FIXTURE_NOW + 3_600_000);
  await page.reload();
  await expect(page.locator('.lead')).toBeVisible({ timeout: 25_000 });
  await expect(page.locator('.banner')).toContainText('Saved copy', { timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('hwm.sets'))).not.toBeNull();
});

test('a server that fails gets a page with a way on', async ({ page }) => {
  const state = await hevy(page, 'fiveWorkouts', { workoutsStatus: 502 });
  await page.goto('/session');
  await expect(h1(page)).toHaveText('Your sessions could not be loaded', { timeout: 20_000 });
  state.workoutsStatus = 200;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.lead')).toBeVisible();
});

test('a limit from Hevy is explained while waiting, then ends in its own page', async ({ page }) => {
  await hevy(page, 'fiveWorkouts', { workoutsStatus: 429 });
  // The waits add up to six minutes, so the page's timers are made to run a thousand times faster.
  await page.addInitScript(() => {
    const real = window.setTimeout;
    window.setTimeout = ((fn: () => void, ms = 0) => real(fn, ms > 1000 ? ms / 1000 : ms)) as typeof window.setTimeout;
  });
  await page.goto('/session');
  await expect(h1(page)).toHaveText('Hevy is limiting requests', { timeout: 20_000 });
  await expect(page.locator('main')).toContainText('You are still connected');
});

test('the saved copy shows at once, and a tab left open asks again after an hour', async ({ page }) => {
  await hevy(page, 'fiveWorkouts');
  await page.goto('/session');
  await expect(page.locator('.lead')).toBeVisible();
  await settled(page);
  await expect(page.locator('.asking')).toBeEmpty();

  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  let asked = 0;
  await page.route('**/api/{count,events}*', async route => { asked++; await held; await route.fallback(); });
  await page.reload();
  // Hevy has not answered yet, and the page is already there.
  await expect(page.locator('.lead')).toBeVisible();
  await expect(page.locator('.asking')).toContainText('Saved copy. Asking Hevy for changes.');
  const top = (await page.locator('.lead').boundingBox())!.y;
  release();
  await expect(page.locator('.asking')).toBeEmpty();
  expect((await page.locator('.lead').boundingBox())!.y).toBe(top);

  const back = () => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const before = asked;
  await page.clock.setFixedTime(FIXTURE_NOW + 30 * 60_000);
  await back();
  await page.waitForTimeout(300);
  expect(asked).toBe(before);
  await page.clock.setFixedTime(FIXTURE_NOW + 61 * 60_000);
  await back();
  await expect.poll(() => asked).toBeGreaterThan(before);
});

test('a browser that keeps nothing still draws the maps', async ({ page }) => {
  await hevy(page, 'fiveWorkouts');
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('blocked', 'SecurityError'); } });
  });
  await page.goto('/session');
  await expect(page.locator('.lead canvas.map')).toBeVisible();
});

test('on a phone, the answer to a tap and whatever has the focus stay above the timeline', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const map = (await page.locator('canvas.map').boundingBox())!;
  await page.locator('canvas.map').click({ position: { x: map.width * .3, y: map.height * .6 } });
  const strip = (await page.locator('.strip').boundingBox())!;
  const answer = (await page.locator('.reading-line').boundingBox())!;
  expect(answer.y).toBeGreaterThan(map.y);
  expect(answer.y + answer.height).toBeLessThanOrEqual(strip.y);
  const buttons = (await page.locator('.steppers').boundingBox())!;
  expect(buttons.y + buttons.height).toBeLessThanOrEqual(strip.y + 1);

  await h1(page).focus();
  for (let n = 0; n < 24; n++) {
    await page.keyboard.press('Tab');
    const hidden = await page.evaluate(() => {
      const el = document.activeElement!;
      if (!el.closest('main, .foot, footer') || el.matches('canvas')) return null;
      const covered = document.querySelector('.strip')!.getBoundingClientRect().top;
      const box = el.getBoundingClientRect();
      return box.bottom > covered + 1 ? `${el.textContent}: ${box.bottom} > ${covered}` : null;
    });
    expect(hidden).toBeNull();
  }
});

test('on a laptop the map of a lift is at least 500 px high', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  expect((await page.locator('canvas.map').boundingBox())!.height).toBeGreaterThanOrEqual(500);
  await expect(page.getByRole('button', { name: 'Show the whole name' })).toBeHidden();
  await page.goto('/sample/session');
  await settled(page);
  const poster = (await page.getByRole('button', { name: 'Make a poster of this session' }).boundingBox())!;
  expect(poster.height).toBeLessThan(60);
  expect(poster.y + poster.height).toBeLessThan(800);
});

test('the key and the words follow the moment shown', async ({ page }) => {
  await page.goto('/sample/lifts');
  await settled(page);
  await page.locator('.tiles-retired summary').click();
  await page.locator('.tiles-retired .tile a').first().click();
  await settled(page);
  await expect(page.locator('.one-map .key')).toContainText('Done before it was retired');
  // The last-time line gives the date, so nothing else on the page repeats it.
  await expect(page.locator('.last-time')).toHaveText(/^Last time, \d+.\w+.\d{4}: .+.×.\d/);
  await expect(page.locator('.summary')).toContainText('Retired: training went on without it');
  await expect(page.locator('main')).not.toContainText(/last done/i);
  await expect(page.locator('.past')).toBeHidden();
  await page.getByRole('slider').focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.one-map .key')).not.toContainText('retired');
  await expect(page.locator('.summary')).not.toContainText('Retired');
});

test('the two lines above a map follow the day shown, and its panel explains the rest', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const summary = page.locator('.summary');
  await expect(summary).toContainText(/Best: 70.kg.×.6, 65.kg.×.15, 40.kg.×.25/);
  await expect(summary).toContainText(/Lately, 14 days: up to 50.kg.×.15/);
  await expect(summary).not.toHaveAttribute('aria-live', /./);
  await page.getByRole('button', { name: 'lb, pounds' }).click();
  await expect(summary).toContainText(/, 88\.2.lb.×.25/);
  await page.goto('/sample/lifts/lat-pulldown-cable?on=2025-11-20');
  await expect(summary).toContainText(/Lately, 14 days: nothing$/);
  await expect(page.locator('.last-time')).toContainText(/^Last time, \d+.Oct.2025: /);
  await page.locator('.one-below > :first-child summary', { hasText: 'How to read this map' }).click();
  const panel = page.locator('.how-to-read');
  await expect(panel).toContainText('It only moves outwards.');
  await expect(panel).toContainText('lately means the last 14 days');
  await expect(panel).toContainText('The marked gaps are days without training.');
  await panel.getByRole('link', { name: 'How it works' }).click();
  await expect(page).toHaveURL('/sample/how');
});

test('Just past the mark lists combinations never done, and each can be looked up', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const items = page.locator('.past button');
  await expect(items).toHaveCount(2);
  for (let n = 0; n < 2; n++) {
    await items.nth(n).click();
    await expect(page.locator('.spot-title')).toContainText('Never done');
  }
  await page.getByRole('slider').focus();
  await page.keyboard.press('PageDown');
  await expect(page.locator('.past')).toBeHidden();
});

test('the sample opens on new ground, with its latest session one tap away', async ({ page }) => {
  await page.goto('/sample/session');
  await expect(page.locator('.kicker')).toContainText(/21.Dec.2026/);
  await page.getByRole('link', { name: /^Latest session, 24.Dec.2026$/ }).click();
  await expect(page.locator('.kicker')).toContainText(/24.Dec.2026/);
  await expect(h1(page)).toContainText('Lateral Raise (Machine)');
});

test('the coastline heads All lifts, and a stretch opens its lift', async ({ page }) => {
  await page.goto('/sample/lifts');
  await settled(page);
  const canvas = page.locator('.coast-canvas');
  const picture = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const now = await picture();
  await page.getByRole('slider').focus();
  await page.keyboard.press('Home');
  await expect.poll(async () => await picture() === now).toBe(false);
  await page.keyboard.press('End');
  await expect.poll(async () => await picture() === now).toBe(true);
  await expect(page.locator('.bay')).toHaveCount(19);
  await page.locator('.bay', { hasText: 'Leg Press' }).click();
  await expect(h1(page)).toHaveText('Leg Press (Machine)');
});

test('going back closes an open dialog and stays on the page', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  for (const name of ['Change lift', 'Make a poster']) {
    await page.getByRole('button', { name }).click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.goBack();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page).toHaveURL('/sample/lifts/lat-pulldown-cable');
  }
});

test('the poster of a session can be shared, or saved where sharing is missing', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', { value: async ({ files }: { files: File[] }) => { document.title = `shared ${files[0]!.name}`; } });
  });
  await page.goto('/sample/session');
  await page.getByRole('button', { name: 'Make a poster of this session' }).click();
  const image = page.locator('.poster-view img');
  await expect(image).toHaveAttribute('alt', /Triceps Rope Pushdown/, { timeout: 20_000 });
  const first = await image.getAttribute('src');
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(page).toHaveTitle(/^shared triceps-rope-pushdown/);
  await page.getByRole('radio', { name: 'The whole lift' }).check();
  await expect(image).not.toHaveAttribute('src', first!, { timeout: 20_000 });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save' }).click();
  expect((await download).suggestedFilename()).toMatch(/^triceps-rope-pushdown.*png$/);
});

test('a possible typo can be hidden and put back on the same page', async ({ page }) => {
  await hevy(page, 'typos');
  await page.goto('/lifts');
  await page.locator('.tile a', { hasText: 'Possible typo' }).first().click();
  await page.getByRole('button', { name: 'Hide this set' }).first().click();
  await expect(page.locator('.undo')).toContainText('Hidden:');
  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect(page.getByRole('button', { name: 'Hide this set' }).first()).toBeVisible();
});

test('a set that is far too light is flagged in the closed row, and can be hidden, put back or kept', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/session');
  await settled(page);
  const headline = (await h1(page).textContent())!;
  const row = page.locator('.log-row', { hasText: 'Chest Press (Machine)' });
  const flag = row.locator('summary .tile-flag');
  await expect(row).not.toHaveAttribute('open');
  await expect(flag).toHaveText('Possible typo');
  await flag.scrollIntoViewIfNeeded();
  await expect(flag).toBeInViewport({ ratio: 1 });
  await expect(row.locator('.log-sets')).toContainText(/7.kg.×.15/);
  await noOverflow(page);
  await row.locator('summary').click();
  await expect(row.locator('.typo')).toContainText(/^Possible typo: 7.kg.×.15\. It is far lighter than every other set of this lift, warm-ups aside\. Hiding it changes this app only, never Hevy\./);
  // The note takes the width of the row, so its two buttons stand side by side.
  const [hide, keep] = await Promise.all(['Hide this set', 'It is right'].map(name => row.getByRole('button', { name }).boundingBox()));
  expect(keep!.x).toBeGreaterThan(hide!.x + hide!.width);

  await row.getByRole('button', { name: 'Hide this set' }).click();
  for (const again of [false, true]) {
    if (again) { await page.reload(); await settled(page); }
    await expect(flag).toHaveCount(0);
    await expect(row.locator('.log-sets')).not.toContainText(/(^|\D)7.kg/);
    await expect(h1(page)).toHaveText(headline);
    if (!again) await expect(page.getByRole('button', { name: 'Put it back' })).toBeFocused();
  }
  // A phone has room for the twelve most trained lifts only.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/sample/lifts');
  await settled(page);
  await expect(page.locator('.bay', { hasText: 'Chest Press (Machine)' }).first().locator('.bay-range')).toHaveText(/^40 to 75.kg$/);

  await page.setViewportSize({ width: 390, height: 844 });

  // Put back from Your data after a reload, and from the note right after hiding.
  await page.goto('/sample/data');
  await page.getByRole('button', { name: /^Put back/ }).click();
  await page.goto('/sample/lifts/chest-press-machine');
  await settled(page);
  await page.getByRole('button', { name: 'Hide this set' }).click();
  await expect(page.locator('.undo')).toContainText(/Hidden: Chest Press \(Machine\), 7.kg.×.15/);
  await expect(page.locator('canvas.map')).toHaveAttribute('aria-label', /from 40.kg to 75.kg/);
  await page.getByRole('button', { name: 'Put it back' }).click();
  await expect(page.locator('canvas.map')).toHaveAttribute('aria-label', /from 7.kg to 75.kg/);
  await page.reload();
  await settled(page);
  await expect(page.locator('.typo')).toBeVisible();

  await page.getByRole('button', { name: 'It is right' }).click();
  await expect(page.locator('.typo')).toHaveCount(0);
  await page.goto('/sample/session');
  await settled(page);
  await expect(row.locator('.log-sets')).toContainText(/7.kg.×.15/);
  await expect(flag).toHaveCount(0);
  await expect(h1(page)).toHaveText(headline);
  await page.goto('/sample/lifts');
  await settled(page);
  await expect(page.locator('.tile', { hasText: 'Chest Press (Machine)' }).first()).toBeVisible();
  await expect(page.locator('.tile', { hasText: 'Chest Press (Machine)' }).locator('.tile-flag')).toHaveCount(0);
});

test('a poster shows breaks only when asked to, by keyboard too, and each time anew', async ({ page }) => {
  await page.goto('/sample/lifts?on=2025-11-20');
  await settled(page);
  const image = page.locator('.poster-view img');
  const tick = page.getByRole('checkbox', { name: 'Show breaks in training' });
  for (let n = 0; n < 2; n++) {
    await page.getByRole('button', { name: 'Make a poster' }).click();
    await expect(image).toHaveAttribute('alt', /20.lifts, 20.Nov.2025/, { timeout: 20_000 });
    expect(await image.getAttribute('alt')).not.toMatch(/break/);
    await expect(tick).not.toBeChecked();
    for (let press = 0; press < 12 && !await tick.evaluate(el => el === document.activeElement); press++) await page.keyboard.press('Tab');
    await expect(tick).toBeFocused();
    await page.keyboard.press('Space');
    await expect(tick).toBeChecked();
    await expect(image).toHaveAttribute('alt', /45-day.break, 20.Nov.2025/, { timeout: 20_000 });
    await expect(tick).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
  }
});

test('a history without a break has no tick box for breaks', async ({ page }) => {
  await hevy(page, 'fiveWorkouts');
  await page.goto('/session');
  await settled(page);
  await page.getByRole('button', { name: /^Make a poster/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Add my Hevy username' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Show breaks in training' })).toHaveCount(0);
});

test('the first session after a break says so, and its neighbours do not', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts/lateral-raise-dumbbell');
  const workouts = await page.evaluate(async () => (await (await fetch('/sample.json')).json() as { id: string; start: string }[]).sort((a, b) => a.start.localeCompare(b.start)));
  const at = workouts.findIndex(w => w.start.startsWith('2025-12-01'));
  const words = page.locator('.kicker-row');
  await page.goto(`/sample/session/${workouts[at]!.id}`);
  await expect(words).toContainText(/1.Dec.2025/);
  await expect(words).toContainText(/First session logged after 45.days$/);
  await noOverflow(page);
  for (const other of [workouts[at - 1]!, workouts[at + 1]!, workouts[0]!]) {
    await page.goto(`/sample/session/${other.id}`);
    await expect(page.locator('.kicker')).toBeVisible();
    await expect(words).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText('First session logged after');
  }
});

for (const [lift, back] of [['lateral-raise-dumbbell', '2025-12-01'], ['lat-pulldown-cable', '2025-12-02']] as const) {
  test(`dragging over the break of 45 days, the words about ${lift} agree with its map at every stop`, async ({ page }) => {
    await page.goto(`/sample/lifts/${lift}?on=2025-11-30`);
    await settled(page);
    const look = () => page.evaluate(() => ({
      day: document.querySelector('.strip-date')!.textContent!.replace(/\u00a0/g, ' '),
      map: document.querySelector('canvas.map')!.getAttribute('aria-label')!.replace(/\u00a0/g, ' '),
      state: document.querySelector('.state')!.textContent!.replace(/\u00a0/g, ' '),
      caption: document.querySelector('.strip-note')!.textContent!.replace(/\u00a0/g, ' '),
    }));
    const markOf = (map: string) => /High-water mark: .*? kg\./.exec(map)![0];
    const still = markOf((await look()).map);
    const [first, last, from, to] = ['2024-02-28', '2026-12-24', '2025-10-08', '2026-01-12'].map(d => Date.parse(d)) as [number, number, number, number];
    const line = (await page.locator('.tl-sea').boundingBox())!;
    const xOf = (t: number) => line.x + (t - first) / (last - first) * line.width;
    await page.mouse.move(xOf(from), line.y + 45);
    await page.mouse.down();
    const seen = { away: 0, back: 0, after: 0 };
    for (let x = xOf(from); x <= xOf(to); x += 1) {
      await page.mouse.move(x, line.y + 45);
      let now = await look();
      // The map and the words are for the same day.
      await expect.poll(async () => { now = await look(); return now.map.includes(`on ${now.day}.`); }, { message: now.day }).toBe(true);
      const days = (Date.parse(`${now.day} UTC`) - Date.parse(back)) / 86_400_000;
      const stays = days >= 0 && days <= 28 && markOf(now.map) === still;
      expect(now.state.includes('The high-water mark stayed where it was.'), now.day).toBe(stays);
      if (stays) expect(now.state).toMatch(/after a 45-day break in training/);
      if (/^Day \d+ of a 45-day break$/.test(now.caption)) { seen.away++; expect(now.state).not.toContain('Back on'); }
      if (stays) seen.back++;
      if (days > 28) { seen.after++; expect(stays).toBe(false); }
    }
    await page.mouse.up();
    expect(Math.min(seen.away, seen.back, seen.after)).toBeGreaterThan(3);
    await page.goto('/sample/lifts?on=2025-12-05');
    await settled(page);
    await expect(page.locator('main')).not.toContainText('stayed where it was');
  });
}

test('with forced colours the chosen option can still be told from the rest', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await page.getByRole('button', { name: 'Make a poster' }).click();
  const background = (label: string) => page.locator('.choices label', { hasText: label }).locator('span').evaluate(el => getComputedStyle(el).backgroundColor);
  expect(await background('Story')).not.toBe(await background('Square'));
  const swatches = await page.locator('.one-map .key .swatch').evaluateAll(all => all.map(el => getComputedStyle(el).backgroundColor + getComputedStyle(el).backgroundImage));
  expect(new Set(swatches).size).toBeGreaterThan(2);
});

// ---------- The first page: still first, then moving ----------

const date = (page: Page) => page.locator('.strip-date');
const FINISHED = /24.Dec.2026/;
/** The first page once it is known whether accounts can connect, which draws it again. */
async function firstPage(page: Page) {
  await hevy(page, 'empty', { signedIn: false });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Connect Hevy' })).toBeEnabled();
  await settled(page);
  await expect(page.locator('canvas.map')).toBeInViewport({ ratio: 0.6 });
}
const tapMap = async (page: Page, x = .3, y = .6) => {
  const box = (await page.locator('canvas.map').boundingBox())!;
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
};

test('the first page rests on the finished map, plays once and rests again', async ({ page }) => {
  await firstPage(page);
  const from = Date.now();
  const words = page.locator('.summary');
  const result = (await words.textContent())!;
  while (Date.now() - from < 5000) {
    expect(await date(page).textContent()).toMatch(FINISHED);
    await page.waitForTimeout(100);
  }
  await expect(page.getByRole('button', { name: 'Pause the timeline' })).toBeVisible();
  await expect(date(page)).not.toHaveText(FINISHED);
  // Somebody may be reading the result, so the words wait while the map moves.
  for (let n = 0; n < 20; n++) {
    expect(await words.textContent()).toBe(result);
    await page.waitForTimeout(150);
  }
  await expect(page.getByRole('button', { name: 'Play the timeline' })).toBeVisible({ timeout: 18_000 - (Date.now() - from) });
  await expect(date(page)).toHaveText(FINISHED);
  await page.waitForTimeout(7500);
  await expect(date(page)).toHaveText(FINISHED);
});

for (const [touch, act] of [
  ['tap', (page: Page) => tapMap(page)],
  ['key press', async (page: Page) => { await page.locator('canvas.map').focus(); await page.keyboard.press('ArrowRight'); }],
  ['scroll', async (page: Page) => { await page.locator('canvas.map').hover(); await page.mouse.wheel(0, 20); }],
] as const) {
  test(`a ${touch} on the figure during the wait cancels the replay`, async ({ page }) => {
    await firstPage(page);
    await page.waitForTimeout(500);
    await act(page);
    const from = Date.now();
    while (Date.now() - from < 8000) {
      expect(await date(page).textContent()).toMatch(FINISHED);
      await page.waitForTimeout(150);
    }
  });
}

test('with reduced motion the first page never moves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await firstPage(page);
  const from = Date.now();
  while (Date.now() - from < 8000) {
    expect(await date(page).textContent()).toMatch(FINISHED);
    await page.waitForTimeout(150);
  }
});

test('a tap on the first page is answered above the map, which stays where it is', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await firstPage(page);
  await page.evaluate(() => document.fonts.ready);
  const place = async () => JSON.stringify(await page.locator('canvas.map').boundingBox());
  const before = await place();
  const answer = page.locator('.summary [role=status]');
  await expect(answer).toBeEmpty();
  for (const [x, y] of [[.3, .6], [.9, .85], [.95, .05], [.12, .3]] as const) {
    await tapMap(page, x, y);
    await expect(answer).toHaveText(/^[\d.]+.kg.×.\d+\. (First reached \d+.\w+.\d{4}, (by|with)|Never done)/);
    await expect(answer).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.summary .key-line')).toBeHidden();
    await expect(page.locator('.figure-note')).not.toHaveAttribute('role');
    await expect(page.locator('.figure-note')).toContainText('or heavier');
    expect(await place()).toBe(before);
  }
  // The axes are outside the ground, so there is nothing to answer.
  await tapMap(page, .5, .99);
  await expect(answer).toBeEmpty();
  await expect(page.locator('.summary .key-line')).toBeVisible();
  await expect(page.locator('.figure-note')).toContainText('Tap a spot');
  expect(await place()).toBe(before);
});

test('a tap during the automatic replay answers for the last day, and one during a replay asked for answers for that day', async ({ page }) => {
  await firstPage(page);
  await expect(page.getByRole('button', { name: 'Pause the timeline' })).toBeVisible({ timeout: 10_000 });
  await expect(date(page)).toHaveText(/202[45]/);
  await tapMap(page);
  await expect(date(page)).toHaveText(FINISHED);
  const answer = page.locator('.summary [role=status]');
  await expect(answer).toHaveText(/First reached/);
  await page.waitForTimeout(600);
  await expect(date(page)).toHaveText(FINISHED);

  await page.getByRole('button', { name: 'Play the timeline' }).click();
  await expect(date(page)).toHaveText(/2024/);
  await expect(answer).toBeEmpty();
  await tapMap(page, .95, .05);
  const stopped = (await date(page).textContent())!;
  expect(stopped).not.toMatch(FINISHED);
  await expect(answer).toHaveText(`${(await answer.locator('strong').textContent())!} Never done by ${stopped}.`);
});

test('an answer survives when it becomes known whether accounts can connect', async ({ page }) => {
  await hevy(page, 'empty', { signedIn: false });
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  await page.route('**/api/session', async route => { await held; await route.fallback(); });
  await page.goto('/');
  await settled(page);
  await expect(page.locator('canvas.map')).toBeInViewport({ ratio: 0.6 });
  await tapMap(page);
  const answer = page.locator('.summary [role=status]');
  await expect(answer).toHaveText(/First reached/);
  const said = (await answer.textContent())!;
  release();
  await expect(page.getByRole('button', { name: 'Connect Hevy' })).toBeEnabled();
  await page.waitForTimeout(8000);
  await expect(answer).toHaveText(said);
  await expect(date(page)).toHaveText(FINISHED);
});

test('the sample leads back to the start page once it is known that nobody can connect', async ({ page }) => {
  const state = await hevy(page, 'empty', { signedIn: false, open: false });
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  await page.route('**/api/session', async route => { await held; await route.fallback(); });
  await page.goto('/sample/lifts');
  await settled(page);
  const link = (name: string) => page.locator('.banner').getByRole('link', { name, exact: true });
  await expect(link('Use your own')).toBeVisible();
  release();
  await expect(link('Start page')).toBeVisible();
  await expect(link('Use your own')).toHaveCount(0);
  await page.getByRole('link', { name: 'How it works' }).first().click();
  await expect(link('Start page')).toHaveAttribute('href', '/');

  state.open = true;
  await page.reload();
  await settled(page);
  await page.waitForTimeout(500);
  await expect(link('Use your own')).toBeVisible();
  // Without an answer nothing is known, so nothing changes.
  state.dead = true;
  await page.reload();
  await settled(page);
  await page.waitForTimeout(1500);
  await expect(link('Use your own')).toBeVisible();
});

test('all lifts of an own log name the new ground that was no usual record, below the cards and at the end of the timeline only', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await hevy(page, 'sixHundred');
  await page.goto('/lifts');
  await settled(page);
  const story = page.locator('.story');
  await expect(story).toHaveText(/^New ground that is easy to miss\d+.sessions took new ground\. In \d+ of them, none of those sets was a new best for weight, set volume or estimated max\. Latest example: \d+.[A-Z][a-z]{2}.\d{4}\.$/);
  const top = async (selector: string) => (await page.locator(selector).last().boundingBox())!.y;
  expect(await top('.story')).toBeGreaterThan(await top('.tiles'));
  const day = (await story.getByRole('link').textContent())!;
  await story.getByRole('link').click();
  await expect(page.locator('.kicker')).toContainText(day);
  await page.goto('/lifts');
  await settled(page);
  await page.getByRole('slider').focus();
  await page.keyboard.press('PageDown');
  await expect(story).toBeHidden();
});

test('the sample tells that story on its start page alone', async ({ page }) => {
  await page.goto('/sample/lifts');
  await settled(page);
  await expect(page.locator('.tiles-current .tile')).toHaveCount(19);
  await expect(page.locator('.story')).toHaveCount(0);
});

test('a session offers what lies just past the mark only when it is the latest of that lift', async ({ page }) => {
  for (const [id, shown] of [['sample-0574', false], ['sample-0200', false], ['sample-0591', true]] as const) {
    await page.goto(`/sample/session/${id}`);
    await settled(page);
    await expect(h1(page)).toHaveCount(1);
    // One line for each lift this was the latest session of, and none twice.
    const lifts = await page.locator('main .just-past').evaluateAll(all => all.map(el => (el.closest('.log-row')?.querySelector('.log-name') ?? document.querySelector('.h1-lift'))!.textContent));
    expect(lifts.length > 0, id).toBe(shown);
    expect(new Set(lifts).size).toBe(lifts.length);
  }
});

test('how it works opens at any of its parts, and Back still leaves the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/session');
  await settled(page);
  await page.getByRole('link', { name: 'How it works' }).first().click();
  await expect(page).toHaveURL('/sample/how');
  const links = page.locator('.contents a');
  await page.locator('.contents summary').click();
  expect(await links.allTextContents()).toEqual(await page.locator('.parts h2').allTextContents());
  for (const name of ['Breaks', 'Which sets count']) {
    await links.getByText(name, { exact: true }).focus();
    await page.keyboard.press('Enter');
    const part = page.getByRole('heading', { name, exact: true });
    await expect(part).toBeFocused();
    await expect(part).toBeInViewport({ ratio: 1 });
  }
  await expect(page.locator('main')).not.toContainText(/\btides?\b/i);
  await page.goBack();
  await expect(page).toHaveURL('/sample/session');
});

// ---------- All lifts by latest new ground ----------

const CALLED = /^In the 28.days to 24.Dec.2026, 7 of these 19 lifts took new ground\. The longest since: Rear Delt Reverse Fly \(Machine\), 6.Feb.2026\.$/;
/** The cards in use, as they stand on the page. */
const cardsOf = (page: Page) => page.locator('.tiles-current .tile a').evaluateAll(all => all.map(el => ({
  title: el.querySelector('.tile-name')!.textContent!, date: el.querySelector('.tile-fact')!.textContent!.replace(/\u00a0/g, ' '),
  ground: el.querySelector('.tile-ground')!.textContent!, address: el.getAttribute('href')!.split(/[?#]/)[0]!,
})));
const titlesOf = async (page: Page) => (await cardsOf(page)).map(card => card.title);
const orderBy = (page: Page, label: string) => page.getByRole('radiogroup', { name: 'Order' }).getByRole('radio', { name: label });

test('the lifts in use can be read by latest new ground, by keyboard and by tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts');
  await settled(page);
  await expect(page.locator('.called p')).toHaveText(CALLED);
  const [trained, ground] = [orderBy(page, 'Most trained'), orderBy(page, 'Latest new ground')];
  await expect(trained).toBeChecked();
  const before = await cardsOf(page);
  expect(before).toHaveLength(19);
  expect(before.every(card => /^(Last done |Done this day)/.test(card.date))).toBe(true);
  expect(before.some(card => card.ground !== '')).toBe(true);
  const others = await page.locator('.tiles:not(.tiles-current) .tile-name').allTextContents();
  const coast = await page.locator('.coast-frame').innerText();

  await trained.focus();
  await page.keyboard.press('ArrowRight');
  await expect(ground).toBeChecked();
  await expect(ground).toBeFocused();
  await expect(page.locator('[aria-live]')).toHaveText('Ordered by latest new ground.');
  const after = await cardsOf(page);
  // Newest first by the dates on the cards themselves, the most trained first on a tie, and those without a date last.
  const time = (card: { date: string }) => (card.date === 'No new ground called yet' ? -Infinity : Date.parse(card.date.replace(/^New ground /, '')));
  const now = new Map(after.map(card => [card.title, card]));
  expect(after.some(card => Number.isNaN(time(card)))).toBe(false);
  expect(after.map(card => card.title)).toEqual(before.map(card => now.get(card.title)!).sort((a, b) => (time(a) === time(b) ? 0 : time(b) - time(a))).map(card => card.title));
  expect(after.at(-3)!.title).toBe('Rear Delt Reverse Fly (Machine)');
  expect(after.slice(-2).map(card => card.date)).toEqual(['No new ground called yet', 'No new ground called yet']);
  expect(after.filter(card => time(card) > Date.parse('26 Nov 2026'))).toHaveLength(7);
  expect(now.get('Lat Pulldown (Cable)')!.date).toBe('New ground 11 Aug 2026');
  expect(after.map(card => card.ground).join('')).toBe('');
  expect(await page.locator('.tiles:not(.tiles-current) .tile-name').allTextContents()).toEqual(others);
  expect(await page.locator('.coast-frame').innerText()).toBe(coast);

  // Neither kept in the address nor stored.
  await expect(page).toHaveURL('/sample/lifts');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/order|ground/);

  // It lasts for the visit: another unit draws the page again, and a lift and back leaves it.
  await page.getByRole('button', { name: 'lb, pounds' }).click();
  await expect(ground).toBeChecked();
  expect(await titlesOf(page)).toEqual(after.map(card => card.title));
  const third = page.locator('.tiles-current .tile a').nth(2);
  await third.click();
  await expect(h1(page)).toContainText(after[2]!.title);
  await page.goBack();
  await expect(ground).toBeChecked();

  await page.locator('.order label', { hasText: 'Most trained' }).click();
  await expect(trained).toBeChecked();
  await expect(trained).toBeFocused();
  await expect(page.locator('[aria-live]')).toHaveText('Ordered by most trained.');
  expect((await cardsOf(page)).map(({ title, date }) => ({ title, date }))).toEqual(before.map(({ title, date }) => ({ title, date })));
  await page.locator('.order label', { hasText: 'Latest new ground' }).click();
  await page.reload();
  await expect(trained).toBeChecked();
});

test('every card opens its own lift in either order', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/sample/lifts');
  await settled(page);
  const address = new Map((await cardsOf(page)).map(card => [card.title, card.address]));
  await page.locator('.order label', { hasText: 'Latest new ground' }).click();
  const cards = await cardsOf(page);
  expect(new Map(cards.map(card => [card.title, card.address]))).toEqual(address);
  const links = page.locator('.tiles-current .tile a');
  for (const [i, { title }] of cards.entries()) {
    await links.nth(i).click();
    await expect(h1(page)).toHaveText(title);
    await page.goBack();
    await expect(links).toHaveCount(cards.length);
  }
});

test('in either order the dates follow the timeline and the cards stay put', async ({ page }) => {
  await page.goto('/sample/lifts');
  await settled(page);
  for (const label of ['Most trained', 'Latest new ground']) {
    await page.locator('.order label', { hasText: label }).click();
    const now = await cardsOf(page);
    const slider = page.getByRole('slider');
    await slider.focus();
    await page.keyboard.press('Home');
    await expect.poll(async () => (await cardsOf(page)).some(card => /ogged until/.test(card.date))).toBe(true);
    expect(await titlesOf(page)).toEqual(now.map(card => card.title));
    await expect(page.locator('.called p')).toHaveText(CALLED);
    await page.keyboard.press('End');
    await expect.poll(() => cardsOf(page)).toEqual(now);
  }
  await page.goto('/sample/lifts?on=2026-08-10');
  await settled(page);
  const trained = await titlesOf(page);
  await page.locator('.order label', { hasText: 'Latest new ground' }).click();
  const then = await cardsOf(page);
  const lat = then.find(card => card.title === 'Lat Pulldown (Cable)')!;
  // Its new ground of 11 Aug was still to come, and no card names a later day.
  expect(Date.parse(lat.date.replace('New ground ', ''))).toBeLessThan(Date.parse('11 Aug 2026'));
  for (const { date } of then) if (date.startsWith('New ground ')) expect(Date.parse(date.slice(11))).toBeLessThan(Date.parse('11 Aug 2026'));
  expect(new Set(then.map(card => card.title))).toEqual(new Set(trained));
  await expect(page).toHaveURL('/sample/lifts?on=2026-08-10');
});

test('the order can change during a replay without ending it', async ({ page }) => {
  await page.goto('/sample/lifts');
  await settled(page);
  await page.getByRole('button', { name: 'Play the timeline' }).click();
  await page.locator('.order label', { hasText: 'Latest new ground' }).click();
  await expect(page.getByRole('button', { name: 'Pause the timeline' })).toBeVisible();
  const titles = await titlesOf(page);
  expect((await cardsOf(page)).every(card => /^(New ground |No new ground|Not? .*logged until)/.test(card.date))).toBe(true);
  await page.getByRole('button', { name: 'Pause the timeline' }).click();
  expect(await titlesOf(page)).toEqual(titles);
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 390, 1440]) {
    test('the order of the lifts fits and is accessible, ' + scheme + ', ' + width + ' px', async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/sample/lifts');
      await settled(page);
      for (const unit of ['kg, kilograms', 'lb, pounds']) {
        await page.getByRole('button', { name: unit }).click();
        for (const label of ['Most trained', 'Latest new ground']) {
          await page.locator('.order label', { hasText: label }).click();
          await expect(orderBy(page, label)).toBeChecked();
          await noOverflow(page);
          const { violations } = await new AxeBuilder({ page }).analyze();
          expect(violations.map(v => v.id)).toEqual([]);
        }
      }
      const boxes = await page.locator('.order label').evaluateAll(all => all.map(el => el.getBoundingClientRect().toJSON() as DOMRect));
      expect(boxes[0]!.y).toBe(boxes[1]!.y);
      for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      await noOverflow(page);
    });
  }
}

for (const lifter of ['oneWorkout', 'fiveWorkouts'] as const) {
  test('too little to order by new ground: ' + lifter, async ({ page }) => {
    await hevy(page, lifter);
    await page.goto('/lifts');
    await settled(page);
    await expect(page.locator('.tile').first()).toBeVisible();
    await expect(page.locator('.called, .order')).toHaveCount(0);
  });
}

const QUIET = 'Not the heaviest set on this lift, the biggest set volume or the best estimated max.';
for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1440]) {
    test(`new ground beside the usual records, from the start page to the session, ${scheme}, ${width} px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 844 });
      const clean = async () => {
        await noOverflow(page);
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(violations.map(v => v.id)).toEqual([]);
      };
      await page.goto('/sample/session');
      await settled(page);
      const lines = page.locator('.lead-lines');
      await expect(lines).toContainText('Until then the most');
      await expect(lines).not.toContainText(/Not the heaviest set|[Nn]o new best/);
      const chest = page.locator('.log-row', { hasText: 'Chest Press (Machine)' }).locator('.log-fact');
      await expect(chest).toHaveText(/75.kg.×.17, before that 16.reps$/);
      await expect(chest).toBeVisible();
      await clean();

      await page.goto('/');
      await settled(page);
      const notices = page.locator('.cartouche dl > div', { hasText: 'What it notices' });
      await expect(notices).toContainText(/In this sample, 311.sessions took new ground\. In 41 of them, /);
      await expect(page.getByText(/311.sessions/)).toHaveCount(1);
      await clean();
      await notices.getByRole('link', { name: 'See one of them' }).click();
      await expect(page).toHaveURL('/sample/session/sample-0574');
      await settled(page);
      await expect(h1(page)).toHaveText(/^Seated Shoulder Press.*: 65.kg.×.15 for the first time\.$/);
      await expect(lines).toContainText(QUIET);
      await clean();
      await page.getByRole('button', { name: 'lb, pounds' }).click();
      await expect(h1(page)).toHaveText(/143\.3.lb.×.15/);
      await expect(lines).toContainText(QUIET);
      await clean();
    });
  }
}

test('the first page shows its map on a phone without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await settled(page);
  // The page is drawn again once it is known whether accounts can connect, so the map is measured until it is there.
  const bottom = async () => { const map = await page.locator('canvas.map').boundingBox(); return map && map.height > 100 ? map.y + map.height : Infinity; };
  await expect.poll(bottom).toBeLessThanOrEqual(844);
});

// ---------- What stays put, and what is on the first screen ----------

for (const own of [false, true]) {
  test(`nothing jumps while ${own ? 'saved sessions are' : 'the sample is'} loading on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    if (own) {
      await hevy(page, 'fortyNoEffort');
      await page.goto('/session');
      await expect(page.locator('.lead')).toBeVisible();
    }
    await page.addInitScript(() => {
      const w = window as unknown as { moved: number };
      w.moved = 0;
      new PerformanceObserver(list => { for (const e of list.getEntries()) w.moved += (e as unknown as { value: number }).value; }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(own ? '/session' : '/sample');
    await expect(page.locator('.lead')).toBeVisible();
    await settled(page);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { moved: number }).moved)).toBeLessThan(0.1);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`the coastline does not move while the words above it change, ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/sample/lifts');
    await settled(page);
    const top = () => page.locator('.head-words').evaluate(el => Math.round(el.getBoundingClientRect().height));
    const at = await top();
    await page.getByRole('slider').focus();
    const seen = new Set<string>();
    await page.keyboard.press('Home');
    for (let n = 0; n < 40; n++) {
      expect(await top()).toBe(at);
      seen.add((await h1(page).textContent())!);
      await page.keyboard.press('PageUp');
    }
    expect(seen.size).toBeGreaterThan(5);
    await page.goto('/sample/lifts?on=2025-11-20');
    await settled(page);
    expect(await top()).toBe(at);
  });
}

const LONG_NAME = 'back-extension-weighted-hyperextension';
const bottom = async (page: Page, selector: string) => { const box = (await page.locator(selector).first().boundingBox())!; return box.y + box.height; };

test('on a phone the summary, the whole map of a lift, its buttons and the answer are above the timeline', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const lift of ['lat-pulldown-cable', 'rear-delt-reverse-fly-machine']) {
    await page.goto(`/sample/lifts/${lift}`);
    await settled(page);
    const strip = (await page.locator('.strip').boundingBox())!.y;
    expect(await bottom(page, '.summary')).toBeLessThanOrEqual((await page.locator('canvas.map').boundingBox())!.y);
    expect(await bottom(page, 'canvas.map')).toBeLessThanOrEqual(strip);
    // The buttons and the answer stand before the key.
    expect(await bottom(page, '.reading-line')).toBeLessThanOrEqual(strip);
    expect(await bottom(page, '.reading-line')).toBeLessThanOrEqual((await page.locator('.one-map .key').boundingBox())!.y);
  }
});

test('on a small phone too, for a name of one line and of two, in both units', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  for (const lift of ['lat-pulldown-cable', 'rear-delt-reverse-fly-machine']) for (const unit of ['kg, kilograms', 'lb, pounds']) {
    await page.goto(`/sample/lifts/${lift}`);
    await settled(page);
    await page.getByRole('button', { name: unit }).click();
    await settled(page);
    expect(await bottom(page, 'canvas.map'), `${lift} ${unit}`).toBeLessThanOrEqual((await page.locator('.strip').boundingBox())!.y);
    expect((await page.locator('canvas.map').boundingBox())!.height).toBeGreaterThanOrEqual(192);
  }
});

test('on a phone the coastline starts high enough to be seen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts');
  await settled(page);
  expect((await page.locator('.coast').boundingBox())!.y).toBeLessThanOrEqual(385);
});

test('a short phone shows a good part of the coastline on its first screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/sample/lifts');
  await settled(page);
  await expect(h1(page)).toHaveText('17 of 19 lifts done lately.');
  await expect(page.locator('.rule')).toContainText('one of the 12 most trained');
  const strip = (await page.locator('.strip').boundingBox())!.y;
  expect(strip - (await page.locator('.coast').boundingBox())!.y).toBeGreaterThan(185);
  // The sentence about the bests keeps no empty line below it.
  expect((await page.locator('.level').boundingBox())!.height).toBeLessThan(25);
});

test('every break has a label that touches no other, on a small phone and with large text', async ({ page }) => {
  const labels = () => page.locator('.tl-break:not([hidden]) .tl-days').evaluateAll(all => all.map(el => {
    const { left, right } = el.getBoundingClientRect();
    return { left, right, text: el.textContent!.replace(/\s/g, ' ') };
  }));
  await page.setViewportSize({ width: 360, height: 640 });
  for (const path of ['/sample/lifts', '/sample/lifts/lat-pulldown-cable']) {
    await page.goto(path);
    await settled(page);
    expect((await labels()).map(l => parseInt(l.text))).toEqual([35, 28, 44, 45, 28]);
    expect((await labels())[0]!.text).toMatch(/ off$/);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect.poll(async () => (await labels())[0]!.text).toMatch(/^35 d( off)?$/);
  const found = await labels();
  found.slice(1).forEach((label, i) => expect(label.left).toBeGreaterThanOrEqual(found[i]!.right));
});

test('a lift says that some of its sets are hidden, also after coming back to it', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await expect(page.locator('.hidden-note')).toHaveCount(0);
  await page.locator('canvas.map').focus();
  await page.getByRole('button', { name: 'Heavier' }).click();
  await page.locator('.spot-sets summary').click();
  await page.getByRole('button', { name: /^Hide the set of/ }).first().click();
  await page.reload();
  await settled(page);
  await expect(page.locator('.hidden-note')).toHaveText(/^1.set of this lift is hidden here\. The map, dates and counts leave it out\. Show hidden sets$/);
});

test('a long name can be shown whole on a phone, below Change lift', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/sample/lifts/${LONG_NAME}`);
  await settled(page);
  const whole = page.getByRole('button', { name: 'Show the whole name' });
  await expect(whole).toBeVisible();
  const change = (await page.getByRole('button', { name: 'Change lift' }).boundingBox())!;
  expect((await whole.boundingBox())!.y).toBeGreaterThanOrEqual(change.y + change.height);
  await whole.click();
  await expect(whole).toHaveCount(0);
  // The ends of the letters may reach a few pixels past the last line, never a whole line.
  expect(await h1(page).evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThan(8);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  for (const path of ['/', '/sample/lifts/lat-pulldown-cable', '/sample/lifts/single-arm-triceps-pushdown-cable']) {
    test(`the map of ${path} stays put all through a replay, ${viewport.width} px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await hevy(page, 'empty', { signedIn: false });
      await page.goto(path);
      await settled(page);
      await expect(page.locator('canvas.map')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (path === '/') await expect(page.getByRole('button', { name: 'Connect Hevy' })).toBeEnabled();
      await page.getByRole('button', { name: /^Play/ }).click();
      await expect(page.getByRole('button', { name: 'Pause the timeline' })).toBeVisible();
      const seen = await page.evaluate(() => new Promise<{ places: string[]; words: number }>(done => {
        const places = new Set<string>();
        const words = new Set<string>();
        const from = performance.now();
        const look = () => {
          const box = document.querySelector('canvas.map')!.getBoundingClientRect();
          // What follows the key stays where it is as well.
          const after = document.querySelector('.figure-note, .look-up')!.getBoundingClientRect().top + scrollY;
          places.add(`${Math.round(box.top + scrollY)}/${Math.round(box.height)}/${Math.round(after)}`);
          words.add(document.querySelector('.summary')!.textContent!);
          if (performance.now() - from < 24_000 && document.querySelector('[aria-label="Pause the timeline"]')) requestAnimationFrame(look);
          else done({ places: [...places], words: words.size });
        };
        look();
      }));
      expect(seen.words).toBeGreaterThan(3);
      expect(seen.places).toHaveLength(1);
    });
  }
}

for (const viewport of [{ width: 360, height: 740 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
  test(`the coastline stays in one place all through a replay, ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/sample/lifts');
    await settled(page);
    await page.getByRole('button', { name: /^Play/ }).click();
    const seen = await page.evaluate(() => new Promise<{ tops: number[]; keys: number }>(done => {
      const tops = new Set<number>();
      const keys = new Set<string>();
      const from = performance.now();
      const look = () => {
        tops.add(Math.round(document.querySelector('.coast-canvas')!.getBoundingClientRect().top + scrollY));
        keys.add(document.querySelector('.coast-frame .key-row')!.textContent!);
        if (performance.now() - from < 12_000) requestAnimationFrame(look);
        else done({ tops: [...tops], keys: keys.size });
      };
      look();
    }));
    expect(seen.keys).toBeGreaterThan(1);
    expect(seen.tops).toHaveLength(1);
  });
}

test('one lift keeps the height of its map all through a replay on a laptop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sample/lifts/rear-delt-reverse-fly-machine');
  await settled(page);
  await page.getByRole('button', { name: /^Play/ }).click();
  const seen = await page.evaluate(() => new Promise<{ heights: number[]; keys: number }>(done => {
    const heights = new Set<number>();
    const keys = new Set<string>();
    const from = performance.now();
    const look = () => {
      heights.add(Math.round(document.querySelector('.one-map canvas')!.getBoundingClientRect().height));
      keys.add(document.querySelector('.one-map .key-row')!.textContent!);
      if (performance.now() - from < 12_000) requestAnimationFrame(look);
      else done({ heights: [...heights], keys: keys.size });
    };
    look();
  }));
  expect(seen.keys).toBeGreaterThan(1);
  expect(seen.heights).toHaveLength(1);
});

test('on a phone the first screen of a session holds the whole map, its weights and the start of its key', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/session');
  await settled(page);
  const map = (await page.locator('.lead canvas.map').boundingBox())!;
  const key = (await page.locator('.lead .key li, .lead .key > *').first().boundingBox())!;
  expect(map.y + map.height).toBeLessThanOrEqual(844);
  expect(map.height).toBeGreaterThan(270);
  expect(key.y + 16).toBeLessThanOrEqual(844);
});

test('on a small phone the answer to a tap on the session map is in view and moves nothing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/sample/session');
  await settled(page);
  const canvas = page.locator('.lead canvas.map');
  const before = (await canvas.boundingBox())!;
  await page.mouse.click(before.x + before.width * .4, before.y + before.height * .5);
  const answer = page.locator('.lead .sets');
  await expect(answer).toContainText(/kg.×/);
  await expect(answer).not.toContainText('This session');
  await expect(answer).toBeInViewport({ ratio: 1 });
  expect((await canvas.boundingBox())!.y).toBe(before.y);
});

test('on a laptop the first screen of a lift holds Just past the mark and the poster button', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const strip = (await page.locator('.strip').boundingBox())!;
  for (const part of [page.locator('.past'), page.getByRole('button', { name: 'Make a poster' })]) {
    const box = (await part.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(strip.y);
  }
});

test('with very large text the coastline keeps every name whole and the timeline leaves room', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts');
  await settled(page);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await page.waitForTimeout(400);
  await noOverflow(page);
  const cut = await page.locator('.bay').evaluateAll(all => all.filter(bay => {
    const label = bay.querySelector('.bay-name')!;
    return label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1;
  }).map(bay => bay.textContent));
  expect(cut).toEqual([]);
  const strip = page.locator('.strip');
  if ((await strip.boundingBox())!.height > 844 * .36) expect(await strip.evaluate(el => getComputedStyle(el).position)).toBe('static');
});

test('the colours in the key of All lifts are the ones on the picture', async ({ page }) => {
  await page.goto('/sample/lifts');
  await settled(page);
  await expect(page.locator('.coast-frame')).toContainText('New ground, last time');
  await expect(page.locator('.coast-frame .key-row').last()).not.toContainText('Retired');
  await expect(page.locator('.tile', { hasText: 'Triceps Rope Pushdown' }).first()).toContainText(/New ground: 40.kg.×.20/);
});

test('the One lift tab goes to the lift last looked at', async ({ page }) => {
  await page.goto('/sample/session');
  await settled(page);
  const tab = page.getByRole('link', { name: 'One lift' });
  await expect(tab).toHaveAttribute('href', /triceps-rope-pushdown$/);
  await page.goto('/sample/lifts/leg-press-machine');
  await settled(page);
  await page.getByRole('link', { name: 'All lifts' }).click();
  await tab.click();
  await expect(h1(page)).toHaveText('Leg Press (Machine)');
});

test('an address of the sample that does not exist says so without blaming Hevy', async ({ page }) => {
  for (const path of ['/sample/session/nope', '/sample/lifts/nope']) {
    await page.goto(path);
    await expect(page.locator('main')).toContainText('may be mistyped');
    await expect(page.locator('main')).not.toContainText('deleted in Hevy');
  }
});

// ---------- News from Hevy, and a connection that ends meanwhile ----------

/** The last session once more, an hour later, under a new id and title. */
function oneMore(lifter: LifterName): Workout {
  const last = lifters[lifter]().at(-1)!;
  const later = (time: string) => new Date(Date.parse(time) + 3_600_000).toISOString();
  return { ...structuredClone(last), id: 'brand-new', title: 'Brand new', start: later(last.start), end: later(last.end) };
}
/** Holds the answers about changes until released. */
async function hold(page: Page): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  await page.route('**/api/{count,events}*', async route => { await held; await route.fallback().catch(() => undefined); });
  return release;
}

test('new sessions replace an untouched page at once', async ({ page }) => {
  const state = await hevy(page, 'fiveWorkouts');
  await page.goto('/session');
  await expect(page.locator('.lead')).toBeVisible();
  await settled(page);
  await expect(page.locator('.asking')).toBeEmpty();
  state.news = [oneMore('fiveWorkouts')];
  await page.reload();
  await expect(page.locator('.kicker')).toContainText('Brand new');
  await expect(page.locator('.asking')).toBeEmpty();
});

test('new sessions wait while the page is in use, and one press shows them', async ({ page }) => {
  const state = await hevy(page, 'fiveWorkouts');
  await page.goto('/session');
  await expect(page.locator('.lead')).toBeVisible();
  await settled(page);
  await expect(page.locator('.asking')).toBeEmpty();
  const release = await hold(page);
  state.news = [oneMore('fiveWorkouts')];
  await page.reload();
  const row = page.locator('.log-row summary').first();
  await row.click();
  const words = await h1(page).textContent();
  release();
  await expect(page.locator('.asking')).toContainText(/1.new session from Hevy\./);
  await expect(h1(page)).toHaveText(words!);
  await expect(page.locator('.kicker')).not.toContainText('Brand new');
  await expect(row).toBeFocused();
  await expect(page.locator('.log-row').first()).toHaveAttribute('open', '');
  await page.locator('.asking').getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.kicker')).toContainText('Brand new');
  await expect(page.locator('.asking')).toBeEmpty();
});

test('after new sessions are shown on another page, the focus is on its heading', async ({ page }) => {
  const state = await hevy(page, 'fiveWorkouts');
  await page.goto('/lifts');
  await settled(page);
  await expect(page.locator('.asking')).toBeEmpty();
  const release = await hold(page);
  state.news = [oneMore('fiveWorkouts')];
  await page.reload();
  await page.locator('.tile a').first().focus();
  await page.keyboard.press('Shift');
  release();
  await page.locator('.asking').getByRole('button', { name: 'Show' }).press('Enter');
  await expect(page.locator('.asking')).toBeEmpty();
  await expect(h1(page)).toBeFocused();
});

test('a hidden set that was corrected in Hevy is no longer called hidden', async ({ page }) => {
  const state = await hevy(page, 'typos');
  const slipped = lifters.typos().find(w => w.exercises.some(e => e.title === 'Leg Curl (Machine)' && e.sets.some(s => s.kg === 400)))!;
  await page.goto(`/session#${slipped.id}`);
  await settled(page);
  const main = page.locator('main');
  await main.locator('.log-row, .lead', { hasText: 'Leg Curl (Machine)' }).first().waitFor();
  // The lift may head the page or have a row of its own.
  await page.evaluate(() => document.querySelectorAll('.log-row').forEach(row => { (row as HTMLDetailsElement).open = true; }));
  await page.locator('.typo', { hasText: /400.kg/ }).getByRole('button', { name: 'Hide this set' }).click();
  await expect(main).toContainText(/1.set of this session is hidden from the maps/);
  const corrected = structuredClone(slipped);
  for (const { sets } of corrected.exercises) for (const set of sets) if (set.kg === 400) set.kg = 40;
  state.news = [corrected];
  await page.reload();
  await expect(main).toContainText('Leg Curl (Machine)');
  await expect(main).not.toContainText('hidden from the maps');
  await expect(main).not.toContainText(/400.kg/);
});

test('a damaged saved history is loaded again from Hevy', async ({ page }) => {
  await hevy(page, 'fiveWorkouts');
  await page.goto('/session');
  await settled(page);
  await expect(page.locator('.asking')).toBeEmpty();
  await page.evaluate(() => new Promise<void>(done => {
    const request = indexedDB.open('tidemark');
    request.onsuccess = () => {
      const transaction = request.result.transaction('history', 'readwrite');
      const store = transaction.objectStore('history');
      const all = store.getAll();
      all.onsuccess = () => {
        const [saved] = all.result as { account: string; workouts: Partial<Workout>[] }[];
        delete saved!.workouts[0]!.exercises;
        store.put(saved, saved!.account);
      };
      transaction.oncomplete = () => { request.result.close(); done(); };
    };
  }));
  await page.reload();
  await expect(page.locator('.lead')).toBeVisible();
  await page.goto('/data');
  await expect(page.getByRole('button', { name: 'Disconnect and delete' })).toBeVisible();
});

test('with every set of a lift hidden, the tab of a connected account does not name it', async ({ page }) => {
  await hevy(page, 'fiveWorkouts');
  const lift = engine.buildCoast(lifters.fiveWorkouts()).lifts[0]!;
  const record = JSON.stringify({ account: 'ann', at: FIXTURE_NOW, hidden: lift.marks.map(m => engine.markId(m)), kept: [] });
  await page.addInitScript(text => localStorage.setItem('hwm.sets', text), record);
  await page.goto(`/lifts#${slug(lift.title)}`);
  await expect(h1(page)).toHaveText(`All sets of ${lift.title} are hidden`);
  await expect(page).toHaveTitle('One lift | High Water Mark for Hevy');
});

test('leaving a replay keeps its day, by a link and by Back', async ({ page }) => {
  const DAY = 86_400_000;
  const day = page.locator('.strip-date');
  const at = async () => Date.parse((await day.textContent())!.replace(/\s/g, ' '));
  await page.goto('/sample/lifts');
  await settled(page);
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await page.getByRole('button', { name: 'Play the timeline' }).click();
  await expect(day).toHaveText(/2025/, { timeout: 25_000 });
  const before = await at();
  await page.getByRole('link', { name: 'Session', exact: true }).click();
  await expect(page.locator('.lead')).toBeVisible();
  await page.goBack();
  await expect(day).toBeVisible();
  const kept = await at();
  expect(kept).toBeGreaterThanOrEqual(before);
  expect(kept).toBeLessThan(Date.parse('2026-12-01'));

  // The browser's own Back changes the entry first, so there the address may be a second or two behind.
  await page.getByRole('button', { name: 'Play the timeline' }).click();
  await expect.poll(at).toBeGreaterThan(kept + 120 * DAY);
  await page.goBack();
  await expect(page).toHaveURL('/sample/lifts');
  await page.goForward();
  await expect(h1(page)).toHaveText('Lat Pulldown (Cable)');
  expect(await at()).toBeGreaterThan(kept);
  expect(await at()).toBeLessThan(Date.parse('2026-12-24'));
});

test('at 320 px with 200% text the sample banner and the open rows of a session fit, while accounts can connect', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await hevy(page, 'empty', { signedIn: false });
  const sides = (selector: string) => page.locator(selector).first().evaluate(el => [...el.children].slice(0, 2).map(child => { const { left, right } = child.getBoundingClientRect(); return { left, right }; }));
  for (const path of ['/sample/session', '/sample/session/sample-0574', '/sample/lifts', '/sample/lifts/lat-pulldown-cable']) {
    await page.goto(path);
    await settled(page);
    await expect(page.locator('.banner a')).toHaveText('Use your own');
    await page.evaluate(() => document.querySelectorAll('.log-row').forEach(row => { (row as HTMLDetailsElement).open = true; }));
    if (path === '/sample/session') {
      // At normal size the words stand beside the small map, and the link beside the words.
      for (const pair of ['.log-open', '.banner']) {
        const [first, second] = await sides(pair);
        expect(second!.left, pair).toBeGreaterThanOrEqual(first!.right);
      }
    }
    await noOverflow(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await noOverflow(page);
  }
});

test('a disconnect in another tab is final, even while changes are on their way and a dialog is open', async ({ page, context }) => {
  const state = await hevy(page, 'fiveWorkouts');
  await page.goto('/session');
  await expect(page.locator('.lead')).toBeVisible();
  await settled(page);
  await expect(page.locator('.asking')).toBeEmpty();
  const release = await hold(page);
  state.news = [oneMore('fiveWorkouts')];
  await page.reload();
  await page.getByRole('button', { name: /Make a poster/ }).click();
  await expect(page.locator('dialog[open]')).toBeVisible();

  const other = await context.newPage();
  await hevy(other, 'fiveWorkouts');
  await other.goto('/data');
  await other.getByRole('button', { name: 'Disconnect and delete' }).click();
  await other.getByRole('button', { name: 'Yes, disconnect and delete' }).click();
  await expect(other.locator('.notice')).toContainText('Disconnected');
  release();
  await expect(page.locator('.notice')).toContainText('Disconnected');
  await page.waitForTimeout(800);
  await expect(page).toHaveURL('/');
  await expect(page.locator('.lead')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('hwm.sets'))).toBeNull();
  const kept = await page.evaluate(() => new Promise<number>(done => {
    const request = indexedDB.open('tidemark');
    request.onsuccess = () => {
      const count = request.result.transaction('history').objectStore('history').count();
      count.onsuccess = () => done(count.result);
    };
  }));
  expect(kept).toBe(0);
});

test('a poster that needs a connection can be tried again, and the focus stays in the dialog', async ({ page }) => {
  let broken = true;
  await page.route('**/*barlow-condensed*.woff*', route => (broken ? route.abort() : route.fallback()));
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await page.getByRole('button', { name: 'Make a poster' }).click();
  const again = page.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible({ timeout: 20_000 });
  await again.focus();
  await page.keyboard.press('Enter');
  await expect(again).toHaveAttribute('aria-disabled', 'false');
  await expect(again).toBeFocused();
  broken = false;
  await page.keyboard.press('Enter');
  await expect(page.locator('.poster-view img')).toBeVisible({ timeout: 20_000 });
  await expect(again).toBeHidden();
  expect(await page.evaluate(() => document.activeElement?.closest('dialog') !== null && /Share|Save/.test(document.activeElement!.textContent!))).toBe(true);
});

test('with forced colours the signs that open a row can be seen', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/sample/session');
  await settled(page);
  const [sign, ground] = await page.locator('.log-row summary').first().evaluate(el => [getComputedStyle(el, '::before').backgroundColor, getComputedStyle(document.body).backgroundColor]);
  expect(sign).not.toBe(ground);
  expect(sign).not.toBe('rgba(0, 0, 0, 0)');
});

test('a browser that cannot start the app gets a plain message', async ({ page, problems }) => {
  await page.addInitScript(() => { Object.defineProperty(window, 'ResizeObserver', { value: undefined }); });
  await page.goto('/');
  await expect(h1(page)).toHaveText('High Water Mark could not start in this browser');
  problems.length = 0;
});

// ---------- Last time's sets and the look-up buttons ----------

const WAYS = ['Lighter', 'Heavier', 'Fewer reps', 'More reps'];
/** Which of the four buttons a finger on their centre does not reach. */
const outOfReach = (page: Page) => page.evaluate(names => names.filter(name => {
  const el = document.querySelector(`.steppers [aria-label="${name}"]`)!;
  const { left, top, width, height } = el.getBoundingClientRect();
  return document.elementFromPoint(left + width / 2, top + height / 2) !== el;
}), WAYS);

for (const height of [664, 844]) {
  test(`on a phone of 390 x ${height} the look-up buttons are above the timeline on arrival`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height });
    test.setTimeout(180_000);
    await page.goto('/sample/lifts');
    await settled(page);
    const lifts = (await cardsOf(page)).map(card => card.address);
    expect(lifts).toHaveLength(19);
    for (const lift of lifts) for (const unit of ['kg, kilograms', 'lb, pounds']) {
      await page.goto(lift);
      await settled(page);
      await page.getByRole('button', { name: unit }).click();
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => outOfReach(page), { message: `${lift} ${unit}` }).toEqual([]);
      const strip = (await page.locator('.strip').boundingBox())!.y;
      await expect.poll(() => bottom(page, '.steppers')).toBeLessThanOrEqual(strip);
      expect((await page.locator('canvas.map').boundingBox())!.height, `${lift} ${unit}`).toBeGreaterThanOrEqual(height === 664 ? 170 : 280);
      // The line that answers is above the timeline or wholly under it, never cut by its edge.
      const line = (await page.locator('.reading-line').boundingBox())!;
      expect(line.y + line.height <= strip + 1 || line.y >= strip - 1, `${lift} ${unit}: ${line.y} to ${line.y + line.height}, timeline at ${strip}`).toBe(true);
      expect(await page.evaluate(() => scrollY)).toBe(0);
    }
  });
}

test('one tap from arrival moves one step from last time, and Clear goes back there', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const values = page.locator('.step-value');
  const title = page.locator('.spot-title strong');
  const group = page.locator('.steppers');
  const tap = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.last-time')).toHaveText(/^Last time, 15.Dec.2026: 50.kg.×.15, 15$/);
  await expect(values).toHaveText([/^50.kg$/, /^15.reps$/]);
  await expect(group).toHaveAccessibleName(/^Look up a weight and rep count, starting from 50.kg for 15.reps$/);
  await expect(title).toHaveCount(0);
  await tap('More reps');
  await expect(title).toHaveText(/^50.kg.×.16$/);
  await expect(page.locator('.strip-note')).toHaveText(/^50.kg.×.16: /);
  await expect(group).toHaveAccessibleName('Look up a weight and rep count');
  expect(await outOfReach(page)).toEqual([]);
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(title).toHaveCount(0);
  await expect(values).toHaveText([/^50.kg$/, /^15.reps$/]);
  for (const name of ['Heavier', 'Heavier', 'Fewer reps', 'Fewer reps', 'Fewer reps']) await tap(name);
  await expect(title).toHaveText(/^60.kg.×.12$/);
});

test('the starting numbers follow the timeline, and a picked spot stays', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable?on=2026-08-11');
  await settled(page);
  const values = page.locator('.step-value');
  await expect(page.locator('.last-time')).toHaveText(/^Last time, 11.Aug.2026: 65.kg.×.15, 15, 8$/);
  await expect(values).toHaveText([/^65.kg$/, /^15.reps$/]);
  await page.getByRole('slider').focus();
  await page.keyboard.press('End');
  await expect(values).toHaveText([/^50.kg$/, /^15.reps$/]);
  await page.getByRole('button', { name: 'More reps', exact: true }).click();
  await page.getByRole('slider').focus();
  await page.keyboard.press('PageUp');
  await page.keyboard.press('Home');
  await expect(page.locator('.strip-date')).toHaveText(/2024/);
  await expect(values).toHaveText([/^50.kg$/, /^16.reps$/]);
  await expect(page.locator('.last-time')).toHaveText(/^Last time, 28.Feb.2024: /);
  // Before the first set the summary says so, and there is no line.
  await page.goto('/sample/lifts/triceps-pushdown?on=2024-06-01');
  await settled(page);
  await expect(page.locator('.last-time')).toBeEmpty();
  await expect(page.locator('.summary')).toContainText('Not logged yet.');
});

test('the last-time line opens that session, and Back returns to the lift', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  await page.getByRole('link', { name: /^Last time, 15.Dec.2026$/ }).click();
  await expect(page).toHaveURL('/sample/session/sample-0589');
  await expect(page.locator('.kicker')).toContainText(/15.Dec.2026/);
  await page.goBack();
  await expect(page).toHaveURL('/sample/lifts/lat-pulldown-cable');
  await expect(h1(page)).toHaveText('Lat Pulldown (Cable)');
});

test('a long line of last time is cut while the timeline is dragged, and whole once a day stays', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts/leg-press-machine');
  await settled(page);
  await page.evaluate(() => document.fonts.ready);
  const line = page.locator('.last-time');
  const tall = () => line.evaluate(el => Math.round(el.getBoundingClientRect().height));
  const room = await tall();
  const heights = await page.evaluate(() => {
    const range = document.querySelector<HTMLInputElement>('.strip input[type=range]')!;
    const seen: { value: number; height: number; cut: boolean }[] = [];
    for (let value = Number(range.max); value >= Number(range.min); value -= 3) {
      range.value = String(value);
      range.dispatchEvent(new Event('input', { bubbles: true }));
      const el = document.querySelector('.last-time')!;
      seen.push({ value, height: Math.round(el.getBoundingClientRect().height), cut: el.scrollHeight > el.clientHeight + 4 });
    }
    return seen;
  });
  expect(new Set(heights.map(s => s.height))).toEqual(new Set([room]));
  const long = heights.find(s => s.cut)!;
  await page.getByRole('slider').evaluate((el: HTMLInputElement, value) => { el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, long.value);
  await expect.poll(tall).toBeGreaterThan(room);
  expect(await line.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(4);
  await noOverflow(page);
});

/** The parts of a lift in the order of the document, with their place on the screen. */
const partsOf = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.one h1, .last-time, .one .summary, .one canvas.map, .steppers, .reading-line, .one-map .key-row')]
  .map(el => ({ part: el.classList[0] ?? el.tagName, top: el.getBoundingClientRect().top + scrollY, bottom: el.getBoundingClientRect().bottom + scrollY, left: el.getBoundingClientRect().left })));

for (const { width, text } of [{ width: 390, text: '100%' }, { width: 320, text: '100%' }, { width: 390, text: '200%' }, { width: 320, text: '200%' }]) {
  test(`on a phone the buttons and the answer come before the key, in the document as on the screen, ${width} px, text ${text}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 664 });
    await page.goto('/sample/lifts/lat-pulldown-cable');
    await settled(page);
    await page.evaluate(size => { document.documentElement.style.fontSize = size; }, text);
    await page.waitForTimeout(300);
    for (const picked of [false, true]) {
      if (picked) await page.getByRole('button', { name: 'More reps', exact: true }).click();
      const parts = await partsOf(page);
      expect(parts.map(p => p.part)).toEqual(['H1', 'last-time', 'summary', 'map', 'steppers', 'reading-line', 'key']);
      parts.slice(1).forEach((p, i) => expect(p.top, `${p.part} below ${parts[i]!.part}`).toBeGreaterThanOrEqual(parts[i]!.bottom - 1));
      expect(await page.locator('.stepper').evaluateAll(all => all.filter(el => el.scrollWidth > el.clientWidth + 1).length)).toBe(0);
      // In the lists below, the weight or the days and the fact beside them keep apart too.
      expect(await page.locator('.past button, .breaks button').evaluateAll(all => all.filter(row => {
        const [first, second] = [...row.children] as [Element, Element];
        // The words can be wider than their box, so their own width counts.
        const words = document.createRange();
        words.selectNodeContents(first);
        const right = Math.max(words.getBoundingClientRect().right, first.getBoundingClientRect().right);
        return right > second.getBoundingClientRect().left && first.getBoundingClientRect().bottom > second.getBoundingClientRect().top + 1;
      }).map(row => row.textContent))).toEqual([]);
      await noOverflow(page);
    }
  });
}

test('on a laptop the buttons stay in the right column and the key under the map', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const at = Object.fromEntries((await partsOf(page)).map(p => [p.part, p]));
  expect(at.map!.bottom - at.map!.top).toBeGreaterThanOrEqual(620);
  expect(at.key!.top).toBeGreaterThanOrEqual(at.map!.bottom);
  expect(at.key!.left).toBe(at.map!.left);
  for (const part of ['H1', 'last-time', 'reading-line', 'steppers']) expect(at[part]!.left).toBeGreaterThan(900);
  expect((await partsOf(page)).map(p => p.part)).toEqual(['H1', 'last-time', 'summary', 'map', 'key', 'reading-line', 'steppers']);
  expect(at['last-time']!.top).toBeGreaterThanOrEqual(at.H1!.bottom);
  expect(at['reading-line']!.top).toBeGreaterThanOrEqual(at['last-time']!.bottom);
  expect(at.steppers!.top).toBeGreaterThanOrEqual(at['reading-line']!.bottom);
  // A window made narrow moves the buttons under the map, with the focus on them.
  await page.getByRole('button', { name: 'More reps', exact: true }).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => (await partsOf(page)).map(p => p.part).join()).toBe('H1,last-time,summary,map,steppers,reading-line,key');
  await expect(page.getByRole('button', { name: 'More reps', exact: true })).toBeFocused();
});

test('the buttons reach every one of the 32 weights of the leg press', async ({ page }) => {
  await page.goto('/sample/lifts/leg-press-machine');
  await settled(page);
  const lighter = page.getByRole('button', { name: 'Lighter', exact: true });
  const heavier = page.getByRole('button', { name: 'Heavier', exact: true });
  for (let n = 0; n < 40 && await lighter.getAttribute('aria-disabled') !== 'true'; n++) await lighter.click();
  const seen = new Set([await page.locator('.step-value').first().textContent()]);
  for (let n = 0; n < 40 && await heavier.getAttribute('aria-disabled') !== 'true'; n++) {
    await heavier.click();
    seen.add(await page.locator('.step-value').first().textContent());
  }
  expect(seen.size).toBe(32);
});
