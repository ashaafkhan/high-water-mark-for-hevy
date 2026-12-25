import type { EventPage, WorkoutPage } from '../../api/_lib/clean';
import type { Workout } from '../types';
import type { History } from './cache';
import { DataError } from './http';

const PARALLEL = 4;
const RECHECK_MS = 30_000;
/** Asking for changes from a day before the last sync covers a wrong clock. Applying a change twice is harmless. */
const OVERLAP_MS = 24 * 3600_000;
const MOST_PASSES = 3;

export type Progress = (done: number, total: number) => void;
export interface Account {
  get<T>(url: string): Promise<T>;
  /** Fails if someone else has signed in since. Also renews a token that is about to expire. */
  confirm(): Promise<void>;
}

/** A workout added or deleted meanwhile moves others between pages, where one can be missed, so the load starts again. */
export async function loadAll(account: Account, onProgress: Progress): Promise<History> {
  const countNow = async () => (await account.get<{ count: number }>('/api/count')).count;
  let count = await countNow();
  for (let pass = 1; pass <= MOST_PASSES; pass++) {
    const history = await loadPages(account, count, onProgress);
    const before = count;
    count = await countNow();
    await account.confirm();
    if (count === before) return history;
  }
  throw new DataError('unavailable', 'The workout list kept changing');
}

async function loadPages(account: Account, count: number, onProgress: Progress): Promise<History> {
  const syncedAt = Date.now();
  const found = new Map<string, Workout>();
  onProgress(0, count);
  await eachPage<WorkoutPage>(account, (page) => `/api/workouts?page=${page}`, ({ workouts }) => {
    for (const workout of workouts) found.set(workout.id, workout);
    onProgress(Math.min(found.size, count), count);
  });
  return { workouts: oldestFirst(found), syncedAt };
}

export async function applyChanges(account: Account, cached: History): Promise<History> {
  const syncedAt = Date.now();
  const since = encodeURIComponent(new Date(cached.syncedAt - OVERLAP_MS).toISOString());
  const pages: EventPage[] = [];
  await eachPage<EventPage>(account, (page) => `/api/events?since=${since}&page=${page}`, (page) => pages.push(page));
  await account.confirm();

  const newestFirst = pages.sort((a, b) => a.page - b.page).flatMap(({ events }) => events);
  const found = new Map(cached.workouts.map((workout) => [workout.id, workout]));
  for (const event of newestFirst.reverse()) {
    if (event.type === 'deleted') found.delete(event.id);
    else found.set(event.workout.id, event.workout);
  }
  return { workouts: oldestFirst(found), syncedAt };
}

/** The first page goes alone, the rest in groups. A long load pauses now and then so one request can renew the token. */
async function eachPage<T extends { pageCount: number }>(
  account: Account, urlOf: (page: number) => string, onPage: (page: T) => void,
): Promise<void> {
  let pageCount = 1;
  const load = async (page: number) => {
    const loaded = await account.get<T>(urlOf(page));
    pageCount = Math.max(pageCount, loaded.pageCount);
    onPage(loaded);
  };
  await load(1);
  let checkedAt = Date.now();
  for (let next = 2; next <= pageCount; next += PARALLEL) {
    if (Date.now() - checkedAt > RECHECK_MS) {
      await account.confirm();
      checkedAt = Date.now();
    }
    const group = Array.from({ length: Math.min(PARALLEL, pageCount - next + 1) }, (_, i) => load(next + i));
    const failed = (await Promise.allSettled(group)).find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

function oldestFirst(found: Map<string, Workout>): Workout[] {
  return [...found.values()].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}
