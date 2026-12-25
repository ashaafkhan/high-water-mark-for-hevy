import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as callback } from '../callback.js';
import { GET as count } from '../count.js';
import { GET as events } from '../events.js';
import { GET as login } from '../login.js';
import { POST as logout } from '../logout.js';
import { GET as session } from '../session.js';
import { GET as workouts } from '../workouts.js';
import { LEGAL, legalGaps } from '../../src/app/legal.js';
import { readConfig } from './config.js';
import { createState, readSession, sessionCookie, stateMatches } from './cookies.js';
import { MOCK_CLIENT, MockHevy } from './mock-hevy.js';

const APP = 'http://localhost:5173';
const key = randomBytes(32);

const rawWorkout = (n: number) => ({
  id: `w${n}`, title: `Session ${n}`, description: 'PRIVATE', start_time: '2026-01-02T10:00:00Z', end_time: '2026-01-02T11:00:00Z',
  exercises: [{ title: 'Bench Press (Barbell)', notes: 'PRIVATE', exercise_template_id: 'A1', sets: [{ index: 0, type: 'normal', weight_kg: 80, reps: 12 }] }],
});

/** Keeps cookies between calls like a browser would. */
class Visitor {
  readonly jar = new Map<string, string>();

  request(path: string, init: RequestInit = {}): Request {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ');
    return new Request(new URL(path, APP), { ...init, headers: { cookie, ...init.headers as Record<string, string> } });
  }

  async call(handler: (request: Request) => Response | Promise<Response>, path: string, init?: RequestInit): Promise<Response> {
    const response = await handler(this.request(path, init));
    for (const line of response.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
      if (line.includes('Max-Age=0')) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    return response;
  }

  /** Follows login to Hevy's consent screen and returns the address Hevy sends the visitor back to. */
  async consent(): Promise<string> {
    const start = await this.call(login, '/api/login');
    const back = await fetch(start.headers.get('location')!, { redirect: 'manual' });
    return back.headers.get('location')!;
  }

  async signIn(): Promise<Response> {
    return this.call(callback, await this.consent());
  }

  get session() { return readSession(this.request('/'), key); }
}

let hevy: MockHevy;
let visitor: Visitor;

beforeEach(async () => {
  hevy = await new MockHevy({
    workouts: Array.from({ length: 12 }, (_, n) => rawWorkout(n)),
    events: [{ type: 'updated', workout: rawWorkout(1) }, { type: 'deleted', id: 'w9', deleted_at: '2026-01-03T00:00:00Z' }],
  }).start();
  vi.stubEnv('HEVY_CLIENT_ID', MOCK_CLIENT.id);
  vi.stubEnv('HEVY_CLIENT_SECRET', MOCK_CLIENT.secret);
  vi.stubEnv('SESSION_KEY', key.toString('base64'));
  vi.stubEnv('APP_URL', APP);
  vi.stubEnv('VERCEL_ENV', 'development');
  vi.stubEnv('HEVY_WEB_URL', hevy.url);
  vi.stubEnv('HEVY_API_URL', hevy.url);
  visitor = new Visitor();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await hevy.stop();
});

/** Passes every answer from the mock through `change`. */
function intercept(change: (url: string, response: Response) => Response | Promise<Response>): void {
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => change(url, await real(url, init)));
}

function alterTokens(change: (body: object) => object): void {
  intercept(async (url, response) => (url.endsWith('/api/token') ? Response.json(change(await response.json() as object)) : response));
}

describe('connecting', () => {
  it('signs in and lands on a clean URL with an opaque, locked-down cookie', async () => {
    const response = await visitor.signIn();
    expect(response.headers.get('location')).toBe(`${APP}/`);
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith('__Host-tidemark='))!;
    expect(cookie).toMatch(/; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);
    expect([...visitor.jar.keys()]).toEqual(['__Host-tidemark']);
    const sealed = visitor.jar.get('__Host-tidemark')!;
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('access');
    const reply = await visitor.call(session, '/api/session');
    expect(await reply.json()).toEqual({ mode: 'connected', username: 'mock_lifter' });
  });

  it('handles a declined consent screen', async () => {
    hevy.deny = true;
    const response = await visitor.signIn();
    expect(response.headers.get('location')).toBe(`${APP}/?connect=denied`);
    expect(visitor.jar.size).toBe(0);
  });

  it.each<[string, (url: string) => string | Promise<string>]>([
    ['a wrong state', (url) => url.replace(/state=.*/, `state=${'A'.repeat(43)}`)],
    ['a missing state', (url) => url.replace(/&state=.*/, '')],
    ['a missing code', () => '/api/callback'],
    ['a missing state cookie', (url) => { visitor.jar.clear(); return url; }],
    ['a used code', async (url) => { await callback(visitor.request(url)); return url; }],
  ])('refuses %s', async (_, tamper) => {
    const url = await tamper(await visitor.consent());
    const response = await visitor.call(callback, url);
    expect(response.headers.get('location')).toBe(`${APP}/?connect=failed`);
    expect(visitor.session).toBeNull();
  });

  it.each([
    ['the client secret is wrong', { error: 'invalid_client' }, 401, 'busy'],
    ['Hevy is down', {}, 503, 'busy'],
    ['Hevy is limiting requests', {}, 429, 'busy'],
    ['Hevy refuses the code', { error: 'invalid_grant' }, 400, 'failed'],
  ])('says what happened when %s', async (_, body, status, result) => {
    const url = await visitor.consent();
    vi.stubGlobal('fetch', async () => Response.json(body, { status }));
    const response = await visitor.call(callback, url);
    expect(response.headers.get('location')).toBe(`${APP}/?connect=${result}`);
    expect(visitor.session).toBeNull();
  });

  it.each(['error=access_denied', 'code=evil&state=evil'])('finishes a login after a forged callback with %s', async (query) => {
    const url = await visitor.consent();
    await visitor.call(callback, `/api/callback?${query}`);
    expect((await visitor.call(callback, url)).headers.get('location')).toBe(`${APP}/`);
    expect(visitor.session).not.toBeNull();
  });

  it.each([['cross-site', '/'], ['same-site', '/']])('does not let a %s page start a connection', async (site, place) => {
    const response = await visitor.call(login, '/api/login', { headers: { 'sec-fetch-site': site } });
    expect(response.headers.get('location')).toBe(place);
    expect(visitor.jar.size).toBe(0);
  });

  it.each(['same-origin', 'none'])('starts a connection for %s', (site) => {
    const response = login(visitor.request('/api/login', { headers: { 'sec-fetch-site': site } }));
    expect(response.headers.get('location')).toContain('/oauth/authorize?');
  });

  it('cleans the username', async () => {
    alterTokens((body) => ({ ...body, username: '<b>mock</b>\u202E_lifter\u0000' }));
    await visitor.signIn();
    expect(visitor.session!.username).toBe('bmock/b_lifter');
  });

  it('refuses an expired or forged state', () => {
    const { state, cookie } = createState(key, 0);
    const request = new Request(APP, { headers: { cookie: cookie.split(';')[0]! } });
    expect(stateMatches(request, state, key, 1)).toBe(true);
    expect(stateMatches(request, state, key, 601_000)).toBe(false);
    expect(stateMatches(request, state, randomBytes(32), 1)).toBe(false);
  });
});

describe('reading', () => {
  beforeEach(async () => { await visitor.signIn(); });

  it('pages through workouts without private text', async () => {
    const response = await visitor.call(workouts, '/api/workouts?page=2');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.text();
    expect(body).not.toContain('PRIVATE');
    expect(JSON.parse(body)).toMatchObject({ page: 2, pageCount: 2, workouts: [{ id: 'w10' }, { id: 'w11' }] });
  });

  it('treats a page past the end as empty', async () => {
    const response = await visitor.call(workouts, '/api/workouts?page=999');
    expect(await response.json()).toEqual({ page: 999, pageCount: 2, workouts: [] });
    const changes = await visitor.call(events, '/api/events?since=2026-01-01T00:00:00Z&page=999');
    expect(await changes.json()).toEqual({ page: 999, pageCount: 1, events: [] });
  });

  it('returns changes and the count', async () => {
    const changes = await visitor.call(events, '/api/events?since=2026-01-01T00:00:00Z&page=1');
    expect(await changes.json()).toMatchObject({ pageCount: 1, events: [{ type: 'updated', workout: { id: 'w1' } }, { type: 'deleted', id: 'w9' }] });
    expect(hevy.paths.at(-1)).toContain('since=2026-01-01T00%3A00%3A00.000Z');
    expect(await (await visitor.call(count, '/api/count')).json()).toEqual({ count: 12 });
  });

  it.each(['/api/workouts?page=0', '/api/workouts?page=1%26x=1', '/api/events?page=1', '/api/events?since=soon'])('rejects %s', async (path) => {
    const response = await visitor.call(path.includes('events') ? events : workouts, path);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'bad-request' });
  });

  it('passes a rate limit through and keeps the session', async () => {
    hevy.rateLimited = true;
    const response = await visitor.call(workouts, '/api/workouts');
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: 'rate-limited' });
    expect(visitor.session).not.toBeNull();
  });

  it('reports an outage and keeps the session', async () => {
    hevy.down = true;
    const response = await visitor.call(workouts, '/api/workouts');
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'hevy-unavailable' });
    expect(visitor.session).not.toBeNull();
  });
});

describe('refreshing', () => {
  it('renews inside the last minute and saves the rotated pair, repeatedly', async () => {
    hevy.tokenSeconds = 59;
    await visitor.signIn();
    for (const round of [1, 2, 3]) {
      const before = visitor.session!.refresh;
      expect((await visitor.call(workouts, '/api/workouts')).status).toBe(200);
      expect(visitor.session!.refresh).not.toBe(before);
      expect(visitor.session!.username).toBe('mock_lifter');
      expect(hevy.refreshes).toBe(round);
    }
  });

  it('does not renew a token with more than a minute left', async () => {
    hevy.tokenSeconds = 90;
    await visitor.signIn();
    await visitor.call(workouts, '/api/workouts');
    expect(hevy.refreshes).toBe(0);
  });

  it('renews with five minutes left when the page opens, before it loads in parallel', async () => {
    hevy.tokenSeconds = 290;
    await visitor.signIn();
    await visitor.call(workouts, '/api/workouts');
    expect(hevy.refreshes).toBe(0);
    await visitor.call(session, '/api/session');
    expect(hevy.refreshes).toBe(1);
  });

  it('renews when Hevy ends an access token early', async () => {
    await visitor.signIn();
    hevy.expireAccess();
    expect((await visitor.call(count, '/api/count')).status).toBe(200);
    expect(hevy.refreshes).toBe(1);
  });

  it('shares one refresh between simultaneous requests', async () => {
    hevy.tokenSeconds = 30;
    await visitor.signIn();
    const responses = await Promise.all([1, 2, 1, 2].map((page) => workouts(visitor.request(`/api/workouts?page=${page}`))));
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(hevy.refreshes).toBe(1);
  });

  it('answers a request that still carries the old cookie after a refresh', async () => {
    hevy.tokenSeconds = 30;
    await visitor.signIn();
    const late = visitor.request('/api/workouts?page=2');
    await visitor.call(workouts, '/api/workouts');
    await visitor.call(workouts, '/api/workouts');
    const newest = visitor.session!.refresh;
    expect((await visitor.call(() => workouts(late), '/')).status).toBe(200);
    expect(visitor.session!.refresh).toBe(newest);
    expect(hevy.refreshes).toBe(2);
  });

  it('keeps the session when one of two parallel requests learns late that its token ended', async () => {
    await visitor.signIn();
    hevy.expireAccess();
    intercept(async (url, response) => {
      if (url.includes('page=2') && response.status === 401) await sleep(200);
      return response;
    });
    const responses = await Promise.all([1, 2].map((page) => visitor.call(workouts, `/api/workouts?page=${page}`)));
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(visitor.session).not.toBeNull();
    expect(hevy.refreshes).toBe(1);
  });

  it('keeps the session when a refresh gets an error page that is not from Hevy', async () => {
    hevy.tokenSeconds = 30;
    await visitor.signIn();
    intercept((url, response) => (url.endsWith('/api/token') ? new Response('<html>Bad Request</html>', { status: 400 }) : response));
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(502);
    expect(visitor.session).not.toBeNull();
  });

  it('signs out at once when the new pair does not fit in the cookie', async () => {
    hevy.tokenSeconds = 30;
    await visitor.signIn();
    alterTokens((body) => ({ ...body, access_token: 'a'.repeat(3000) }));
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(401);
    expect(visitor.jar.size).toBe(0);
  });

  it('saves the rotated pair even when the next call is rate limited', async () => {
    hevy.tokenSeconds = 30;
    await visitor.signIn();
    const before = visitor.session!.refresh;
    hevy.rateLimited = true;
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(429);
    expect(visitor.session!.refresh).not.toBe(before);
    hevy.rateLimited = false;
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(200);
  });

  it('keeps the session when the refresh itself hits an outage', async () => {
    hevy.tokenSeconds = 30;
    await visitor.signIn();
    hevy.down = true;
    expect((await visitor.call(session, '/api/session')).status).toBe(502);
    expect(visitor.session).not.toBeNull();
  });
});

describe('losing access', () => {
  beforeEach(async () => { await visitor.signIn(); });

  it('clears the session when access was revoked', async () => {
    hevy.revoke();
    const response = await visitor.call(workouts, '/api/workouts');
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'signed-out' });
    expect(visitor.jar.size).toBe(0);
  });

  it('clears the session on a 401 after a successful refresh', async () => {
    hevy.refuseAccess = true;
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(401);
    expect(hevy.refreshes).toBe(1);
    expect(visitor.jar.size).toBe(0);
  });

  it('ignores and clears a tampered cookie', async () => {
    const value = visitor.jar.get('__Host-tidemark')!;
    visitor.jar.set('__Host-tidemark', value.slice(0, 40) + (value[40] === 'A' ? 'B' : 'A') + value.slice(41));
    const response = await visitor.call(session, '/api/session');
    expect(await response.json()).toEqual({ mode: 'signed-out', connectOpen: true });
    expect(visitor.jar.size).toBe(0);
  });

  it('stays disconnected when a refresh finishes after logout, and can sign in again', async () => {
    hevy.tokenSeconds = 30;
    await visitor.signIn();
    intercept(async (_, response) => { await sleep(100); return response; });
    const running = workouts(visitor.request('/api/workouts'));
    await visitor.call(logout, '/api/logout', { method: 'POST', headers: { origin: APP } });
    const late = await visitor.call(() => running, '/');
    expect(late.status).toBe(401);
    expect(late.headers.getSetCookie()).toEqual([]);
    expect(visitor.session).toBeNull();
    await visitor.signIn();
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(200);
  });

  it('disconnects only for a same-site POST', async () => {
    const post = (headers: Record<string, string>) => visitor.call(logout, '/api/logout', { method: 'POST', headers });
    expect((await post({})).status).toBe(403);
    expect((await post({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await post({ origin: 'null' })).status).toBe(403);
    expect((await post({ origin: APP, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect(visitor.session).not.toBeNull();
    expect((await post({ origin: APP, 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    expect(visitor.jar.size).toBe(0);
  });
});

describe('configuration', () => {
  it.each(['HEVY_CLIENT_ID', 'HEVY_CLIENT_SECRET', 'SESSION_KEY', 'APP_URL'])('closes connecting without %s', async (name) => {
    vi.stubEnv(name, '');
    const reply = await visitor.call(session, '/api/session');
    expect(reply.status).toBe(200);
    expect(await reply.json()).toEqual({ mode: 'signed-out', connectOpen: false });
    expect(login(visitor.request('/api/login')).headers.get('location')).toBe('/?connect=closed');
    expect((await visitor.call(callback, '/api/callback?code=x')).headers.get('location')).toBe('/?connect=closed');
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(503);
  });

  it('ends existing sessions once connections are closed', async () => {
    await visitor.signIn();
    expect(visitor.session).not.toBeNull();
    vi.stubEnv('CONNECTIONS_CLOSED', '1');
    expect((await visitor.call(workouts, '/api/workouts')).status).toBe(503);
    const reply = await visitor.call(session, '/api/session');
    expect(await reply.json()).toEqual({ mode: 'signed-out', connectOpen: false });
    expect(visitor.jar.size).toBe(0);
    expect(login(visitor.request('/api/login')).headers.get('location')).toBe('/?connect=closed');
  });

  it('ignores Hevy address overrides in production', () => {
    expect(readConfig()?.hevyApi).toBe(hevy.url);
    vi.stubEnv('VERCEL_ENV', 'production');
    const before = structuredClone(LEGAL);
    Object.assign(LEGAL, { operator: 'A person', contact: 'a@b.test', trainingOff: true, basis: { ...LEGAL.basis, confirmed: true } });
    expect(readConfig()).toMatchObject({ hevyWeb: 'https://hevy.com', hevyApi: 'https://api.hevyapp.com' });
    Object.assign(LEGAL, before);
  });

  it('keeps a deployed site closed until the privacy notice is complete', () => {
    const complete = { ...LEGAL, operator: 'A person', contact: 'a@b.test', trainingOff: true, basis: { ...LEGAL.basis, confirmed: true } };
    expect(legalGaps(complete)).toEqual([]);
    for (const gap of [{ operator: null }, { contact: null }, { trainingOff: false }, { basis: { ...complete.basis, confirmed: false } }]) {
      expect(legalGaps({ ...complete, ...gap })).toHaveLength(1);
    }
    const before = structuredClone(LEGAL);
    Object.assign(LEGAL, complete, { contact: null });
    for (const place of ['production', 'preview']) {
      vi.stubEnv('VERCEL_ENV', place);
      expect(readConfig()).toBeNull();
    }
    vi.stubEnv('VERCEL_ENV', 'development');
    expect(readConfig()).not.toBeNull();
    Object.assign(LEGAL, before);
  });

  it('stays closed, and ignores address overrides, on a host that does not say it is deployed', () => {
    vi.stubEnv('VERCEL_ENV', undefined);
    expect(readConfig()).not.toBeNull();
    vi.stubEnv('APP_URL', 'https://site.example');
    const before = structuredClone(LEGAL);
    Object.assign(LEGAL, { operator: 'A person', contact: null, trainingOff: true, basis: { ...LEGAL.basis, confirmed: true } });
    expect(readConfig()).toBeNull();
    Object.assign(LEGAL, { contact: 'a@b.test' });
    expect(readConfig()).toMatchObject({ hevyWeb: 'https://hevy.com', hevyApi: 'https://api.hevyapp.com' });
    Object.assign(LEGAL, before);
  });

  it('requires https outside localhost', () => {
    vi.stubEnv('APP_URL', 'http://tidemark.example');
    expect(readConfig()).toBeNull();
  });

  it('refuses to write a cookie near the browser limit', () => {
    const large = { id: 'x', access: 'a'.repeat(1200), refresh: 'r'.repeat(1200), expiresAt: 0, username: null };
    expect(sessionCookie(large, key).length).toBeLessThan(3700);
    expect(() => sessionCookie({ ...large, access: 'a'.repeat(3000) }, key)).toThrow('too large');
  });

  it('never writes to the log', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((method) => vi.spyOn(console, method));
    await visitor.signIn();
    await visitor.call(workouts, '/api/workouts');
    hevy.revoke();
    await visitor.call(workouts, '/api/workouts');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
