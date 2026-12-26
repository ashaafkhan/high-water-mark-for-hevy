import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workout } from '../types';
import { FakeIndexedDB, FakeServer, workout } from './fakes';
import { createDataSource, type Browser } from './index';

const DAY = 86_400_000;
const ignore = () => {};
const ids = (workouts: Workout[]) => workouts.map(({ id }) => id);
const newestFirst = (count: number) => Array.from({ length: count }, (_, i) => workout(count - i));

let server: FakeServer;
let idb: FakeIndexedDB;
let sleeps: number[];

/** A new page load: same server and same disk, fresh memory. */
function visit(changes: Partial<Browser> = {}) {
  return createDataSource({
    fetch: server.fetch,
    sleep: async (ms, signal) => {
      sleeps.push(ms);
      signal?.throwIfAborted();
    },
    indexedDB: idb.factory,
    locks: undefined,
    channel: undefined,
    goTo: ignore,
    ...changes,
  });
}

beforeEach(() => {
  server = new FakeServer();
  server.workouts = newestFirst(95);
  idb = new FakeIndexedDB();
  sleeps = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('first visit', () => {
  it('loads every workout, oldest first, and reports progress', async () => {
    const progress: number[][] = [];
    const loaded = await visit().workouts((done, total) => progress.push([done, total]));
    expect(ids(loaded)).toEqual(ids(newestFirst(95).reverse()));
    expect(progress[0]).toEqual([0, 95]);
    expect(progress.at(-1)).toEqual([95, 95]);
    expect(progress.map(([done]) => done)).toEqual(progress.map(([done]) => done).toSorted((a, b) => a! - b!));
  });

  it('starts with single requests, then runs four at a time', async () => {
    await visit().workouts(ignore);
    expect(server.calls.slice(0, 3)).toEqual(['/api/session', '/api/count', '/api/workouts?page=1']);
    expect(server.mostInFlight).toBe(4);
  });

  it('copes with an empty account', async () => {
    server.workouts = [];
    expect(await visit().workouts(ignore)).toEqual([]);
  });

  it('counts a workout once when a new one shifts the pages', async () => {
    server.workouts.splice(10, 0, server.workouts[9]!);
    expect(await visit().workouts(ignore)).toHaveLength(95);
  });

  it('runs simultaneous calls one after the other', async () => {
    const data = visit();
    await Promise.all([data.session(), data.workouts(ignore), data.workouts(ignore)]);
    expect(server.calls.filter((url) => url.startsWith('/api/workouts'))).toHaveLength(10);
    expect(server.calls.filter((url) => url.startsWith('/api/events'))).toHaveLength(1);
  });

  it('takes the shared lock when the browser has one', async () => {
    const request = vi.fn((_name: string, work: () => Promise<unknown>) => work());
    await visit({ locks: { request } as unknown as LockManager }).session();
    expect(request).toHaveBeenCalledOnce();
  });

  it('lets one request renew the token during a long load', async () => {
    const now = vi.spyOn(Date, 'now');
    let clock = Date.UTC(2026, 11, 25);
    now.mockImplementation(() => (clock += 20_000));
    await visit().workouts(ignore);
    now.mockRestore();
    expect(server.calls.filter((url) => url === '/api/session').length).toBeGreaterThan(1);
  });
});

describe('a list that changes during the first load', () => {
  const duringPageSix = (change: () => void) => {
    let changed = false;
    server.beforeAnswer = (url) => {
      if (changed || url !== '/api/workouts?page=6') return;
      changed = true;
      change();
    };
  };

  it('misses nothing when a workout is added', async () => {
    server.workouts = newestFirst(100);
    duringPageSix(() => server.workouts.unshift(workout(101)));
    expect(ids(await visit().workouts(ignore))).toEqual(ids(newestFirst(101).reverse()));
  });

  it('misses nothing when a workout is deleted', async () => {
    duringPageSix(() => server.workouts.shift());
    expect(ids(await visit().workouts(ignore))).toEqual(ids(newestFirst(94).reverse()));
  });

  it('keeps nothing if the list never settles', async () => {
    server.beforeAnswer = (url) => {
      if (url === '/api/workouts?page=6') server.workouts.shift();
    };
    await expect(visit().workouts(ignore)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(idb.stored.size).toBe(0);
  });
});

describe('someone else signing in from another tab', () => {
  const bobs = [workout(502), workout(501)];
  const switchToBob = () => {
    server.username = 'bob';
    server.workouts = bobs;
    server.events = [{ type: 'updated', workout: workout(503) }];
  };

  it('starts again for them during a first load', async () => {
    server.beforeAnswer = (url) => {
      if (url === '/api/workouts?page=6') switchToBob();
    };
    expect(ids(await visit().workouts(ignore))).toEqual(['w501', 'w502']);
    expect([...idb.stored.keys()]).toEqual(['bob']);
  });

  it('starts again for them during a later sync', async () => {
    await visit().workouts(ignore);
    server.beforeAnswer = (url) => {
      if (url.startsWith('/api/events')) switchToBob();
    };
    expect(ids(await visit().workouts(ignore))).toEqual(['w501', 'w502']);
    expect([...idb.stored.keys()]).toEqual(['bob']);
  });
});

describe('trouble', () => {
  it('waits longer each time it is rate limited, and retries one at a time', async () => {
    server.failures = Array.from({ length: 6 }, () => ({ path: '/api/workouts?page=2', status: 429 }));
    server.failures.push({ path: '/api/workouts?page=3', status: 429 }, { path: '/api/workouts?page=4', status: 429 });
    expect(await visit().workouts(ignore)).toHaveLength(95);
    expect(sleeps).toHaveLength(8);
    expect(Math.max(...sleeps)).toBeGreaterThanOrEqual(60_000);
    expect(server.mostRetriesInFlight).toBe(1);
  });

  it('honours Retry-After', async () => {
    let refused = false;
    const fetch: Browser['fetch'] = async (url, init) => {
      if (url !== '/api/count' || refused) return server.fetch(url, init);
      refused = true;
      return new Response(null, { status: 429, headers: { 'Retry-After': '7' } });
    };
    await visit({ fetch }).workouts(ignore);
    expect(sleeps).toEqual([7000]);
  });

  it('waits out a full five-minute limit before giving up', async () => {
    server.failures = Array.from({ length: 50 }, () => ({ path: '/api/count', status: 429 }));
    await expect(visit().workouts(ignore)).rejects.toMatchObject({ kind: 'busy' });
    expect(sleeps.reduce((a, b) => a + b)).toBeGreaterThan(300_000);
  });

  it('retries server errors, then says so', async () => {
    server.failures = [{ path: '/api/count', status: 502 }];
    expect(await visit().workouts(ignore)).toHaveLength(95);
    server.failures = Array.from({ length: 9 }, () => ({ path: '/api/count', status: 502 }));
    idb.stored.clear();
    await expect(visit().workouts(ignore)).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('keeps nothing when the first load fails halfway', async () => {
    server.failures = Array.from({ length: 9 }, () => ({ path: '/api/workouts?page=5', status: 502 }));
    await expect(visit().workouts(ignore)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(idb.stored.size).toBe(0);
  });

  it('falls back to sample mode when there is no server', async () => {
    const page = async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
    expect(await visit({ fetch: page }).session()).toEqual({ mode: 'signed-out', connectOpen: false, unanswered: true });
    expect(sleeps).toEqual([]);
  });
});

describe('later visits', () => {
  beforeEach(async () => {
    await visit().workouts(ignore);
    server.calls.length = 0;
  });

  it('asks only for changes and applies the newest one per workout', async () => {
    server.events = [
      { type: 'updated', workout: workout(96) },
      { type: 'updated', workout: workout(5, 'Edited twice') },
      ...Array.from({ length: 10 }, (_, i) => ({ type: 'updated' as const, workout: workout(40 + i, 'Edited') })),
      { type: 'updated', workout: workout(5, 'Edited once') },
      { type: 'deleted', id: 'w7' },
      { type: 'updated', workout: workout(7, 'Edited before deletion') },
    ];
    const loaded = await visit().workouts(ignore);
    expect(server.calls.some((url) => url.startsWith('/api/workouts'))).toBe(false);
    expect(loaded).toHaveLength(95);
    expect(ids(loaded)).not.toContain('w7');
    expect(loaded.at(-1)!.id).toBe('w96');
    expect(loaded.find(({ id }) => id === 'w5')!.title).toBe('Edited twice');

    server.events = [];
    expect(await visit().workouts(ignore)).toEqual(loaded);
  });

  it('asks from before the last sync, to allow for a wrong clock', async () => {
    await visit().workouts(ignore);
    const url = server.calls.find((call) => call.startsWith('/api/events'))!;
    const since = Date.parse(new URL(url, 'http://localhost').searchParams.get('since')!);
    expect(Date.now() - since).toBeGreaterThanOrEqual(24 * 3600_000);
  });

  it('shows the cached copy when changes cannot be loaded, without a long wait', async () => {
    server.failures = Array.from({ length: 20 }, () => ({ path: '/api/events', status: 429 }));
    expect(await visit().workouts(ignore)).toHaveLength(95);
    expect(sleeps).toHaveLength(2);
  });

  it.each([429, 502])('shows the cached copy when every request fails with %i', async (status) => {
    server.failures = Array.from({ length: 20 }, () => ({ path: '/api', status }));
    expect(await visit().workouts(ignore)).toHaveLength(95);
    expect(idb.stored.size).toBe(1);
  });

  it('does not show a cached copy to someone else when their own workouts cannot be loaded', async () => {
    server.username = 'bob';
    server.failures = Array.from({ length: 20 }, () => ({ path: '/api/count', status: 502 }));
    await expect(visit().workouts(ignore)).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('loads everything again after 30 days without a sync', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * DAY);
    await visit().workouts(ignore);
    expect(server.calls).toContain('/api/workouts?page=1');
    expect(server.calls.some((url) => url.startsWith('/api/events'))).toBe(false);
  });

  it.each([[29, 1], [31, 0]])('after %i days and with the server down, keeps %i copies', async (days, copies) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + days * DAY);
    server.failures = Array.from({ length: 20 }, () => ({ path: '/api', status: 502 }));
    await visit().session();
    expect(idb.stored.size).toBe(copies);
  });

  it('never shows one person the workouts of another', async () => {
    server.username = 'bob';
    server.workouts = [workout(500)];
    expect(ids(await visit().workouts(ignore))).toEqual(['w500']);
    expect([...idb.stored.keys()]).toEqual(['bob']);
  });

  it('separates people within one page load too', async () => {
    const data = visit();
    await data.workouts(ignore);
    server.username = 'bob';
    server.workouts = [workout(500)];
    expect(ids(await data.workouts(ignore))).toEqual(['w500']);
  });

  it('clears the cache once the session has ended', async () => {
    server.signedIn = false;
    expect(await visit().session()).toEqual({ mode: 'signed-out', connectOpen: true });
    expect(idb.stored.size).toBe(0);
    await expect(visit().workouts(ignore)).rejects.toMatchObject({ kind: 'signed-out' });
  });

  it('finds out quietly when Hevy ended the access, and only then clears the copy', async () => {
    server.failures = [{ path: '/api/count', status: 429 }];
    expect(await visit().stillAllowed()).toBe(true);
    expect(idb.stored.size).toBe(1);
    server.failures = [{ path: '/api/count', status: 401 }];
    expect(await visit().stillAllowed()).toBe(false);
    expect(idb.stored.size).toBe(0);
  });

  it('clears the cache when access is revoked during a sync', async () => {
    server.failures = [{ path: '/api/events', status: 401 }];
    await expect(visit().workouts(ignore)).rejects.toMatchObject({ kind: 'signed-out' });
    expect(idb.stored.size).toBe(0);
  });
});

describe('a damaged saved copy', () => {
  const set = { index: 0, type: 'normal' as const, kg: 40, reps: 8, km: null, sec: null, rpe: null };
  const row = { title: 'Row', templateId: null, sets: [set] };
  it.each<[string, (copy: any) => void]>([
    ['no exercises in one workout', (copy) => { delete copy.workouts[3].exercises; }],
    ['no list of workouts', (copy) => { copy.workouts = null; }],
    ['an empty place among the workouts', (copy) => { copy.workouts[0] = null; }],
    ['an exercise without sets', (copy) => { copy.workouts[0].exercises = [{ title: 'Row' }]; }],
    ['a weight that is no number', (copy) => { copy.workouts[0].exercises = [{ ...row, sets: [{ ...set, kg: '40' }] }]; }],
    ['no date of the last sync', (copy) => { delete copy.syncedAt; }],
  ])('with %s is deleted, and all is loaded again', async (_, damage) => {
    server.workouts[0]!.exercises = [structuredClone(row)];
    const loaded = await visit().workouts(ignore);
    expect((await visit().saved())?.workouts).toEqual(loaded);
    damage(idb.stored.get('ann'));
    expect(await visit().saved()).toBeNull();
    expect(idb.stored.size).toBe(0);
    expect(await visit().workouts(ignore)).toEqual(loaded);
  });
});

describe('without a usable cache', () => {
  it.each([
    ['missing', undefined],
    ['blocked', { open: () => { throw new Error('SecurityError'); } } as unknown as IDBFactory],
  ])('works in memory when IndexedDB is %s', async (_, indexedDB) => {
    const data = visit({ indexedDB });
    expect(await data.workouts(ignore)).toHaveLength(95);
    server.calls.length = 0;
    expect(await data.workouts(ignore)).toHaveLength(95);
    expect(server.calls.some((url) => url.startsWith('/api/workouts'))).toBe(false);
    await data.disconnect();
  });

  it('still returns workouts when storage is full', async () => {
    idb.failWrites = true;
    expect(await visit().workouts(ignore)).toHaveLength(95);
  });

  it('stores nothing when the account has no name to file it under', async () => {
    server.username = null;
    expect(await visit().workouts(ignore)).toHaveLength(95);
    expect(idb.stored.size).toBe(0);
  });
});

describe('disconnect', () => {
  it('ends the session and clears memory and disk', async () => {
    const data = visit();
    await data.workouts(ignore);
    await data.disconnect();
    expect(server.signedIn).toBe(false);
    expect(idb.stored.size).toBe(0);
    server.signedIn = true;
    server.calls.length = 0;
    await data.workouts(ignore);
    expect(server.calls).toContain('/api/workouts?page=1');
  });

  it('stops a load in progress and leaves nothing behind', async () => {
    const data = visit();
    let leaving: Promise<void> | undefined;
    const loading = data.workouts((done) => {
      if (done >= 50) leaving ??= data.disconnect();
    });
    await expect(loading).rejects.toMatchObject({ kind: 'signed-out' });
    await leaving;
    expect(idb.stored.size).toBe(0);
    expect(server.calls.at(-1)).toBe('/api/logout');
  });

  it('reports failure when storage cannot be opened, and works the next time', async () => {
    await visit().workouts(ignore);
    const data = visit();
    idb.failOpens = 1;
    await expect(data.disconnect()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(idb.stored.size).toBe(1);
    await data.disconnect();
    expect(idb.stored.size).toBe(0);
  });

  it('stops a rate-limited load in another tab', async () => {
    const channels = [new BroadcastChannel('test'), new BroadcastChannel('test')] as const;
    let last: Promise<unknown> = Promise.resolve();
    const locks = {
      request: (_name: string, work: () => Promise<unknown>) => (last = last.then(work, work)),
    } as unknown as LockManager;
    server.failures = [{ path: '/api/workouts?page=5', status: 429 }];
    let limited = ignore;
    const waiting = new Promise<void>((resolve) => (limited = resolve));
    const untilStopped: Browser['sleep'] = (_ms, signal) =>
      new Promise((_, reject) => {
        signal!.addEventListener('abort', () => reject(signal!.reason));
        limited();
      });

    const loading = visit({ locks, channel: channels[0], sleep: untilStopped }).workouts(ignore);
    const stopped = expect(loading).rejects.toMatchObject({ kind: 'signed-out' });
    await waiting;
    await visit({ locks, channel: channels[1] }).disconnect();
    await stopped;
    expect(idb.stored.size).toBe(0);
    expect(server.signedIn).toBe(false);
    for (const channel of channels) channel.close();
  });

  it('clears the cache even when the server cannot be reached, and reports it', async () => {
    const data = visit();
    await data.workouts(ignore);
    server.failures = [{ path: '/api/logout', status: 500 }];
    await expect(data.disconnect()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(idb.stored.size).toBe(0);
  });
});

it('connects through the login endpoint', () => {
  const goTo = vi.fn();
  visit({ goTo }).connect();
  expect(goTo).toHaveBeenCalledWith('/api/login');
});

describe('sample', () => {
  it('loads only when asked, once, and can be tried again after a failure', async () => {
    const data = visit();
    expect(server.calls).toEqual([]);
    server.failures = [{ path: '/sample.json', status: 404 }];
    await expect(data.sample()).rejects.toMatchObject({ kind: 'unavailable' });
    await data.sample();
    await data.sample();
    expect(server.calls).toHaveLength(2);
  });

  it('holds the whole history and nothing private', () => {
    const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
    const exercises = sample.flatMap((w) => w.exercises);
    const sets = exercises.flatMap((e) => e.sets);
    expect(sample).toHaveLength(592);
    expect(sets).toHaveLength(10_484);
    expect(new Set(ids(sample)).size).toBe(592);

    const keys = (items: object[]) => [...new Set(items.flatMap(Object.keys))];
    expect(keys(sample)).toEqual(['id', 'title', 'start', 'end', 'exercises']);
    expect(keys(exercises)).toEqual(['title', 'templateId', 'sets']);
    expect(keys(sets)).toEqual(['index', 'type', 'kg', 'reps', 'km', 'sec', 'rpe']);
    const titles = ['Push', 'Pull', 'Legs', 'Upper', 'Full body', 'Session'];
    expect(sample.filter((w) => !titles.includes(w.title))).toEqual([]);
  });

  it('gives no real hour or length for any session', () => {
    const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
    const sessionsOn = new Map<string, number>();
    for (const { start, end } of sample) {
      const day = start.slice(0, 10);
      const earlier = sessionsOn.get(day) ?? 0;
      sessionsOn.set(day, earlier + 1);
      expect([start, end]).toEqual([`${day}T${12 + 2 * earlier}:00:00`, `${day}T${13 + 2 * earlier}:00:00`]);
    }
  });
});
