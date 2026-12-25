// The built site and its real functions on a local port, with the mock Hevy behind them. Nothing here reaches the internet.
import { expect, test as base, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import * as callback from '../../api/callback';
import * as count from '../../api/count';
import * as events from '../../api/events';
import * as login from '../../api/login';
import * as logout from '../../api/logout';
import * as session from '../../api/session';
import * as workouts from '../../api/workouts';
import { MOCK_CLIENT, MockHevy } from '../../api/_lib/mock-hevy';
import type { Workout } from '../../src/types';
import { FIXTURE_NOW, lifters, type LifterName } from '../fixtures/lifters';

const DIST = 'dist';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.map': 'application/json',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
};

type Handler = (request: Request) => Response | Promise<Response>;
const FUNCTIONS: Record<string, { GET?: Handler; POST?: Handler }> = { callback, count, events, login, logout, session, workouts };

interface VercelConfig {
  rewrites: { source: string; destination: string }[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
}
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as VercelConfig;
const rewrites = vercel.rewrites.map(r => ({ from: new RegExp(`^${r.source}$`), to: r.destination }));
const headerRules = vercel.headers.map(r => ({ from: new RegExp(`^${r.source}$`), headers: r.headers }));

const isFile = (path: string) => !normalize(path).includes('..') && statSync(join(DIST, normalize(path)), { throwIfNoEntry: false })?.isFile() === true;
/** As on Vercel: a file wins over a rewrite, a folder answers with its index, and an unknown address gets 404.html. */
function fileFor(pathname: string): { path: string; status: number } {
  const plain = decodeURI(pathname);
  const path = [plain, `${plain.replace(/\/$/, '')}/index.html`, rewrites.find(r => r.from.test(pathname))?.to].find(p => p !== undefined && isFile(p));
  return path ? { path, status: 200 } : { path: '/404.html', status: 404 };
}

async function answer(req: IncomingMessage, res: ServerResponse, origin: string) {
  const url = new URL(req.url ?? '/', origin);
  for (const rule of headerRules) if (rule.from.test(url.pathname)) for (const { key, value } of rule.headers) res.setHeader(key, value);

  const name = /^\/api\/([a-z]+)$/.exec(url.pathname)?.[1];
  if (url.pathname.startsWith('/api/')) {
    const handler = name ? FUNCTIONS[name]?.[req.method as 'GET' | 'POST'] : undefined;
    if (!handler) return void res.writeHead(name && FUNCTIONS[name] ? 405 : 404).end();
    const headers = new Headers(Object.entries(req.headers).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v] as [string, string]] : [])));
    const response = await handler(new Request(url, { method: req.method, headers }));
    res.statusCode = response.status;
    response.headers.forEach((value, key) => { if (key !== 'set-cookie') res.setHeader(key, value); });
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) res.setHeader('set-cookie', cookies);
    return void res.end(Buffer.from(await response.arrayBuffer()));
  }

  const { path, status } = fileFor(url.pathname);
  res.statusCode = status;
  res.setHeader('content-type', TYPES[extname(path)] ?? 'application/octet-stream');
  res.end(readFileSync(join(DIST, normalize(path))));
}

export interface Site {
  origin: string;
  /** Every address the browser asked this server for, as a host would record it. */
  requested: string[];
  use(hevy: MockHevy): void;
  open(connecting: 'open' | 'not-open' | 'closed'): void;
  /** Cuts every connection, as in an outage. */
  down: boolean;
  stop(): Promise<void>;
}

/** One per Playwright worker, because the functions read their settings from this process's environment. */
export async function startSite(): Promise<Site> {
  const server = createServer((req, res) => {
    if (site.down && req.url?.startsWith('/api/')) return void req.socket.destroy();
    site.requested.push(req.url ?? '');
    answer(req, res, site.origin).catch(() => res.writeHead(500).end());
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const site: Site = {
    origin: `http://localhost:${(server.address() as AddressInfo).port}`,
    requested: [],
    down: false,
    use(hevy) {
      process.env.HEVY_WEB_URL = hevy.url;
      process.env.HEVY_API_URL = hevy.url;
    },
    open(connecting) {
      process.env.HEVY_CLIENT_ID = connecting === 'not-open' ? '' : MOCK_CLIENT.id;
      process.env.CONNECTIONS_CLOSED = connecting === 'closed' ? '1' : '';
    },
    async stop() {
      server.closeAllConnections();
      await new Promise(done => server.close(done));
    },
  };
  process.env.HEVY_CLIENT_SECRET = MOCK_CLIENT.secret;
  process.env.SESSION_KEY = randomBytes(32).toString('base64');
  process.env.APP_URL = site.origin;
  return site;
}

export const PRIVATE = 'private-words-that-must-never-arrive';

/** A workout as Hevy sends it, newest first, with the private fields filled in. */
export function rawWorkouts(clean: Workout[]): object[] {
  return clean.map(w => ({
    id: w.id, title: w.title, description: PRIVATE, routine_id: PRIVATE, media: [{ url: `https://example.test/${PRIVATE}` }],
    start_time: w.start, end_time: w.end, created_at: w.start, updated_at: w.end,
    exercises: w.exercises.map((e, index) => ({
      index, title: e.title, notes: PRIVATE, pinned_notes: [PRIVATE], exercise_template_id: e.templateId, superset_id: null,
      sets: e.sets.map(s => ({
        index: s.index, type: s.type, weight_kg: s.kg, reps: s.reps, rpe: s.rpe, duration_seconds: s.sec,
        distance_meters: s.km === null ? null : s.km * 1000, custom_metric: null,
      })),
    })),
  })).sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time));
}

interface TestFixtures {
  problems: string[];
  /** Addresses this test opens although they do not exist. Any other missing file is a problem. */
  unknown: Set<string>;
  /** Puts this lifter's history into the mock Hevy and returns the mock, to act out failures. */
  hevyFor(lifter: LifterName | Workout[]): Promise<MockHevy>;
}

export const test = base.extend<TestFixtures, { site: Site }>({
  site: [async ({}, use) => {
    const site = await startSite();
    await use(site);
    await site.stop();
  }, { scope: 'worker' }],
  baseURL: async ({ site }, use) => use(site.origin),

  hevyFor: async ({ site, context }, use) => {
    const started: MockHevy[] = [];
    site.down = false;
    site.open('open');
    await use(async lifter => {
      const mock = await new MockHevy({ workouts: rawWorkouts(typeof lifter === 'string' ? lifters[lifter]() : lifter) }).start();
      started.push(mock);
      site.use(mock);
      await context.clock.setFixedTime(FIXTURE_NOW);
      return mock;
    });
    await Promise.all(started.map(mock => mock.stop()));
  },

  unknown: async ({}, use) => use(new Set()),

  /** Fails on any console error, page error, blocked resource or request to another site, in every tab. */
  problems: [async ({ context, site, unknown }, use) => {
    const problems: string[] = [];
    context.on('weberror', e => problems.push(String(e.error().stack)));
    context.on('console', m => {
      // A failed request is logged by the browser itself. Tests that cause one check what the page says instead.
      if ((m.type() === 'error' || m.type() === 'warning') && !/Failed to load resource/.test(m.text())) problems.push(m.text());
    });
    context.on('request', r => {
      const local = r.url().startsWith(site.origin) || r.url().startsWith('http://127.0.0.1:');
      if (/^https?:/.test(r.url()) && !local) problems.push(`outside request: ${r.url()}`);
    });
    context.on('response', r => {
      if (r.status() === 404 && !r.url().includes('/api/') && !unknown.has(new URL(r.url()).pathname)) problems.push(`missing file: ${r.url()}`);
    });
    await use(problems);
    expect(problems).toEqual([]);
  }, { auto: true }],
});
export { expect };

export const h1 = (page: Page) => page.locator('h1');
export const settled = (page: Page) => expect(page.locator('.loading, [aria-busy]')).toHaveCount(0, { timeout: 25_000 });

/** Presses the real button and goes through the real functions and the mock consent. */
export async function connect(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Connect Hevy' }).click();
  await expect(page).toHaveURL('/session');
  await settled(page);
}

export async function noOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), page.url()).toBeLessThanOrEqual(0);
}
