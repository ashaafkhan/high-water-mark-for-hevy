// What a search engine, a chat app and a visitor without JavaScript get, and which addresses exist.
import type { Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEGAL } from '../../src/app/legal';
import { PAGES, SHARE, TEXTS } from '../../src/app/pages';
import { BRAND } from '../../src/brand';
import { expect, h1, noOverflow, settled, test } from './site';

const ORIGIN = `https://${BRAND.address}`;
const UNLISTED = ['/session', '/lifts', '/data', '/privacy', '/sample', '/sample/session', '/sample/session/sample-0592', '/sample/data', '/sample/how', '/sample/lifts/leg-press-machine', '/sample/nope', '/sample/lifts/nope'];

const meta = (page: Page, name: string) => page.locator(`meta[name="${name}"], meta[property="${name}"]`).getAttribute('content');
const canonical = (page: Page) => page.locator('link[rel="canonical"]');
const plain = (text: string) => text.replace(/\s+/g, ' ').toLowerCase();

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const { path, title, description } of PAGES) {
    test(`${path} has its own words and tags`, async ({ page }) => {
      expect((await page.goto(path))!.status()).toBe(200);
      await expect(page).toHaveTitle(title);
      await expect(canonical(page)).toHaveAttribute('href', ORIGIN + path);
      await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
      expect(await meta(page, 'description')).toBe(description);
      expect(await meta(page, 'og:title')).toBe(title);
      expect(await meta(page, 'og:description')).toBe(description);
      expect(await meta(page, 'og:url')).toBe(ORIGIN + path);
      expect(await meta(page, 'og:image')).toBe(ORIGIN + SHARE.file);
      expect(await meta(page, 'og:image:alt')).toBe(SHARE.alt);

      await expect(h1(page)).toHaveText(TEXTS[path]!.h1);
      await expect(page.locator('main')).toContainText(BRAND.independence);
      const words = (await page.locator('main p').allTextContents()).join(' ');
      if (path === '/' || path === '/how') expect(words.length).toBeGreaterThan(400);
      const links = await page.locator('main a').evaluateAll(all => all.map(a => a.getAttribute('href')));
      expect(links).toEqual(PAGES.map(p => p.path).filter(p => p !== path));
      for (const width of [320, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await noOverflow(page);
      }
    });
  }
});

for (const { path, title } of PAGES) {
  test(`${path} keeps its title in the app, and shows all that its file says`, async ({ page, site }) => {
    site.open('not-open');
    const titles: string[] = [];
    await page.exposeFunction('sawTitle', (seen: string) => titles.push(seen));
    await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => (window as unknown as { sawTitle(t: string): void }).sawTitle(document.title)).observe(document.head, { subtree: true, childList: true, characterData: true });
    }));
    await page.goto(path);
    await settled(page);
    await expect(page).toHaveTitle(title);
    expect(titles.filter(seen => seen !== title)).toEqual([]);
    await expect(h1(page)).toHaveText(TEXTS[path]!.h1);
    const shown = plain(await page.locator('body').evaluate(body => [...body.querySelectorAll('h1, p, dt, dd, span, li')].map(el => el.textContent).join(' | ')));
    // Colons join a name to its meaning in the file, where the page sets them as two parts.
    for (const part of TEXTS[path]!.paragraphs.flatMap(text => text.split(/[.:](?:\s|$)/)).filter(Boolean)) expect.soft(shown, part).toContain(plain(part));
  });
}

test('titles follow the page while moving about, and a page that fails does not keep the name', async ({ page }) => {
  await page.goto('/');
  await settled(page);
  await page.getByRole('link', { name: 'How it works' }).first().click();
  await expect(page).toHaveTitle(PAGES[1]!.title);
  await page.goto('/sample/lifts?on=2025-11-20');
  await settled(page);
  await expect(page).toHaveTitle(PAGES[2]!.title);
  await page.goto('/sample/lifts/leg-press-machine');
  await expect(page).toHaveTitle(`Leg Press (Machine) | ${BRAND.fullName}`);
  await page.route('**/sample.json', route => route.abort());
  await page.goto('/sample/lifts');
  await expect(page).toHaveTitle(`The sample could not be loaded | ${BRAND.fullName}`, { timeout: 25_000 });
});

test('addresses of the app answer, and ask search engines to leave them out', async ({ request }) => {
  for (const path of UNLISTED) {
    const answer = await request.get(path);
    expect(answer.status(), path).toBe(200);
    const html = await answer.text();
    expect(html, path).toContain('<meta name="robots" content="noindex">');
    expect(html, path).not.toMatch(/rel="canonical"|og:url/);
  }
});

test('an unknown address answers 404 with the page of the app', async ({ page, unknown }) => {
  for (const path of ['/nope', '/how/nope', '/lifts/typed-by-hand', '/nope.html', '/assets/nope.js']) {
    unknown.add(path);
    const answer = (await page.goto(path))!;
    expect(answer.status(), path).toBe(404);
    expect(await answer.text()).toContain('noindex');
    await expect(h1(page), path).toHaveText('No page at this address');
  }
});

test('robots.txt names the sitemap, which lists the four pages by their own addresses', async ({ request }) => {
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  expect(robots).not.toContain('Disallow');
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).not.toContain('lastmod');
  const listed = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]!);
  expect(listed).toEqual(PAGES.map(({ path }) => ORIGIN + path));
  for (const address of listed) {
    const answer = await request.get(address.slice(ORIGIN.length));
    expect(answer.status(), address).toBe(200);
    const html = await answer.text();
    expect(html).toContain(`<link rel="canonical" href="${address}">`);
    expect(html).not.toContain('noindex');
  }
});

test('the preview picture is there, in the size its tags give', async ({ page, request }) => {
  const picture = await request.get(SHARE.file);
  expect(picture.headers()['content-type']).toBe('image/jpeg');
  expect((await picture.body()).length).toBeLessThan(300_000);
  await page.goto('/how');
  const size = await page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, SHARE.file);
  expect(size).toEqual([SHARE.width, SHARE.height]);
});

test('the start page says what the map tells, and its words move nothing when they come', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  await page.route('**/sample.json', async route => { await held; await route.continue(); });
  await page.goto('/');
  const tells = page.locator('section.cartouche').first();
  const count = tells.getByText(/^311.sessions/);
  await expect(tells.getByRole('heading')).toHaveText('What the map tells you');
  await expect(count).toBeHidden();
  await expect(tells.getByText('See one of them')).toBeHidden();
  const before = (await tells.boundingBox())!.height;
  release();
  await expect(count).toBeVisible();
  await expect(tells.locator('dt')).toHaveText(['Every rep record', 'What it notices', 'What you did lately']);
  expect((await tells.boundingBox())!.height).toBe(before);
});

test('without the sample the start page counts nothing', async ({ page }) => {
  await page.route('**/sample.json', route => route.abort());
  await page.goto('/');
  await expect(page.locator('.figure-note')).toContainText('could not be loaded', { timeout: 25_000 });
  await expect(page.locator('section.cartouche').first().locator('dt')).toHaveText(['Every rep record', 'What you did lately']);
});

test('only the script with the privacy page names the operator, and nothing claims a tie to Hevy', () => {
  const files = readdirSync('dist', { recursive: true, encoding: 'utf8' }).filter(file => /\.(html|xml|txt|js|css|json|map|svg)$/.test(file));
  const personal = [LEGAL.operator!, ...LEGAL.operator!.split(' '), LEGAL.contact!].map(word => word.toLowerCase());
  const naming = files.filter(file => {
    const text = readFileSync(join('dist', file), 'utf8').toLowerCase();
    return personal.some(word => text.includes(word)) || text.includes('github.com/');
  });
  expect(naming.map(file => file.replace(/-[\w-]{8}\.js/, '.js').replace(/\\/g, '/')).sort()).toEqual(['assets/index.js', 'assets/index.js.map']);
  for (const file of files.filter(name => /\.(html|xml|txt)$/.test(name))) expect(readFileSync(join('dist', file), 'utf8'), file).not.toMatch(/\bofficial|\bpartner|\bapproved/i);
});
