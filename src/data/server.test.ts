import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { MOCK_CLIENT, MockHevy } from '../../api/_lib/mock-hevy';
import { createDataSource } from './index';

const APP = 'http://localhost:5173';
const ignore = () => {};
const handlers = import.meta.glob<Record<string, (request: Request) => Promise<Response>>>('../../api/*.ts');
const cookies = new Map<string, string>();
const events: object[] = [];
const hevy = new MockHevy({ workouts: Array.from({ length: 95 }, (_, i) => raw(95 - i)), events });

function raw(n: number) {
  const time = new Date(Date.UTC(2026, 0, n)).toISOString();
  return { id: `w${n}`, title: 'Push', start_time: time, end_time: time, exercises: [] };
}

/** Calls the real /api functions the way a browser would, cookies included. */
async function browse(path: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(path, APP);
  const handler = await handlers[`../..${url.pathname}.ts`]!();
  const cookie = [...cookies].map((pair) => pair.join('=')).join('; ');
  const method = init.method ?? 'GET';
  const response = await handler[method]!(new Request(url, { method, headers: { cookie, origin: APP } }));
  for (const line of response.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
    if (value) cookies.set(name!, value);
    else cookies.delete(name!);
  }
  return response;
}

beforeAll(async () => {
  await hevy.start();
  vi.stubEnv('HEVY_CLIENT_ID', MOCK_CLIENT.id);
  vi.stubEnv('HEVY_CLIENT_SECRET', MOCK_CLIENT.secret);
  vi.stubEnv('SESSION_KEY', randomBytes(32).toString('base64'));
  vi.stubEnv('APP_URL', APP);
  vi.stubEnv('HEVY_WEB_URL', hevy.url);
  vi.stubEnv('HEVY_API_URL', hevy.url);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await hevy.stop();
});

it('signs in, renews once, syncs changes and notices revoked access, against the real functions', async () => {
  const data = createDataSource({ fetch: browse, sleep: async () => {}, indexedDB: undefined, locks: undefined, channel: undefined, goTo: ignore });
  expect(await data.session()).toEqual({ mode: 'signed-out', connectOpen: true });

  const login = await browse('/api/login');
  const consent = await fetch(login.headers.get('location')!, { redirect: 'manual' });
  await browse(consent.headers.get('location')!);
  expect(await data.session()).toEqual({ mode: 'connected', username: 'mock_lifter' });

  hevy.expireAccess();
  expect(await data.workouts(ignore)).toHaveLength(95);
  expect(hevy.refreshes).toBe(1);

  events.push({ type: 'updated', workout: raw(200) }, { type: 'deleted', id: 'w3' }, { type: 'deleted', id: 'w4' });
  expect(await data.workouts(ignore)).toHaveLength(94);

  hevy.revoke();
  await expect(data.workouts(ignore)).rejects.toMatchObject({ kind: 'signed-out' });
  expect(await data.session()).toEqual({ mode: 'signed-out', connectOpen: true });
});
