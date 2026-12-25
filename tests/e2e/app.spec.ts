// The app's behaviour with its own /api answers acted out, so that any answer can be tested. site.spec.ts uses the real ones.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { FIXTURE_NOW, lifters, type LifterName } from '../fixtures/lifters';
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

test('a spot can be read by click, by keys on the map and by the buttons', async ({ page }) => {
  await page.goto('/sample/lifts/lat-pulldown-cable');
  await settled(page);
  const spot = page.locator('.look-up');
  await page.getByRole('button', { name: 'Heavier', exact: true }).click();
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
  await page.getByRole('button', { name: 'Heavier', exact: true }).click();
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
  await expect(page.locator('.summary')).toContainText(/Retired: last done \d/);
  await expect(page.locator('.state')).toContainText('Last done');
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
  await expect(summary).toContainText(/nothing\. Last done \d+.Oct.2025/);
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

test('all lifts say what a heaviest-weight chart misses, at the end of the timeline only', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sample/lifts');
  await settled(page);
  const story = page.locator('.story');
  await expect(story).toHaveText(/^What a heaviest-weight chart misses311 of 592.sessions took new ground\. In 205 of them, no lift that took it had a new heaviest weight\. Latest example: 21.Dec.2026\.$/);
  await expect(story).not.toBeInViewport();
  await page.goto('/sample/lifts?on=2026-12-01');
  await settled(page);
  await expect(story).toBeHidden();
  await page.goto('/sample/lifts');
  await story.getByRole('link').click();
  await expect(page.locator('.kicker')).toContainText(/21.Dec.2026/);
});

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

test('on a phone the summary and the whole map of a lift are above the timeline', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const lift of ['lat-pulldown-cable', 'rear-delt-reverse-fly-machine']) {
    await page.goto(`/sample/lifts/${lift}`);
    await settled(page);
    const strip = (await page.locator('.strip').boundingBox())!.y;
    expect(await bottom(page, '.summary')).toBeLessThanOrEqual((await page.locator('canvas.map').boundingBox())!.y);
    expect(await bottom(page, 'canvas.map')).toBeLessThanOrEqual(strip);
    if (lift === 'lat-pulldown-cable') expect(await bottom(page, '.one-map .key')).toBeLessThanOrEqual(strip);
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
