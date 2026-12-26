import type { DataSource, Session, Workout } from '../types';
import { offered } from './browser';
import { createCache, type SavedHistory } from './cache';
import { createGetJson, DataError, sleep, type Fetch, type GetOptions, type Sleep } from './http';
import { applyChanges, loadAll, type Progress } from './sync';

export type { SavedHistory } from './cache';
export { DataError, type DataErrorKind } from './http';

export interface Source extends DataSource {
  /** `unanswered`: nobody could be asked, so this says nothing about the connection. */
  session(): Promise<Session & { unanswered?: true }>;
  /** One quiet request that reaches Hevy. False when Hevy refused it for good, and the saved copy is then gone. */
  stillAllowed(): Promise<boolean>;
  /** The copy in this browser, without asking anybody. A copy that is too old to keep or damaged is deleted instead. */
  saved(): Promise<SavedHistory | null>;
}

export interface Browser {
  fetch: Fetch;
  sleep: Sleep;
  indexedDB: IDBFactory | undefined;
  locks: LockManager | undefined;
  /** Reaches the other open tabs. */
  channel: Pick<BroadcastChannel, 'postMessage' | 'onmessage'> | undefined;
  goTo(url: string): void;
}

const DISCONNECTED = 'disconnected';
/** With a cached copy to show, nobody should wait out a full rate limit window. */
const CACHED_PATIENCE = 2;

class AccountChanged extends Error {}

export function createDataSource(browser: Browser): Source {
  const getJson = createGetJson(browser.fetch, browser.sleep);
  const cache = createCache(browser.indexedDB);
  const alone = createQueue(browser.locks);
  let visit = new AbortController();
  let sample: Promise<Workout[]> | null = null;

  if (browser.channel) {
    browser.channel.onmessage = ({ data: message }) => {
      if (message !== DISCONNECTED) return;
      endVisit();
      alone(() => cache.clear()).catch(() => undefined);
    };
  }

  function endVisit() {
    visit.abort(new DataError('signed-out', 'Disconnected'));
    visit = new AbortController();
  }

  async function currentSession(options: GetOptions): Promise<Session> {
    const session = await getJson<Session>('/api/session', options);
    if (session.mode === 'signed-out') await cache.clear().catch(() => undefined);
    return session;
  }

  async function currentAccount(options: GetOptions): Promise<string | null> {
    const session = await currentSession(options);
    if (session.mode === 'signed-out') throw new DataError('signed-out', 'Not connected to Hevy');
    return session.username;
  }

  async function sync(signal: AbortSignal, onProgress: Progress): Promise<Workout[]> {
    let cached = await cache.load();
    const options = () => ({ signal, patience: cached ? CACHED_PATIENCE : undefined });
    try {
      const username = await currentAccount(options());
      if (cached?.account !== username) cached = null;
      if (cached) onProgress(cached.workouts.length, cached.workouts.length);
      const account = {
        get: <T>(url: string) => getJson<T>(url, options()),
        async confirm() {
          if ((await currentAccount(options())) !== username) throw new AccountChanged();
        },
      };
      const history = await (cached ? applyChanges(account, cached) : loadAll(account, onProgress));
      signal.throwIfAborted();
      // Without a username there is no telling whose cache this would be, so nothing is kept.
      if (username) await cache.save({ account: username, ...history });
      return history.workouts;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof AccountChanged) return sync(signal, onProgress);
      const ended = error instanceof DataError && error.kind === 'signed-out';
      if (ended) await cache.clear().catch(() => undefined);
      if (cached && !ended) return cached.workouts;
      throw error;
    }
  }

  return {
    /** If the server cannot answer, the site still works with the sample. */
    async session() {
      const { signal } = visit;
      try {
        return await alone(async () => {
          await cache.load(); // Deletes an expired copy even if the server cannot answer.
          return currentSession({ signal });
        });
      } catch {
        return { mode: 'signed-out', connectOpen: false, unanswered: true };
      }
    },

    async stillAllowed() {
      const { signal } = visit;
      try {
        await alone(() => getJson('/api/count', { signal, patience: 0 }));
      } catch (error) {
        if (signal.aborted || !(error instanceof DataError) || error.kind !== 'signed-out') return true;
        await alone(() => cache.clear()).catch(() => undefined);
        return false;
      }
      return true;
    },

    sample() {
      return (sample ??= getJson<Workout[]>('/sample.json').catch((error: unknown) => {
        sample = null;
        throw error;
      }));
    },

    saved: () => cache.load(),

    workouts(onProgress) {
      const { signal } = visit;
      return alone(() => sync(signal, onProgress));
    },

    connect() {
      browser.goTo('/api/login');
    },

    async disconnect() {
      endVisit();
      browser.channel?.postMessage(DISCONNECTED);
      await alone(async () => {
        const cleared = await cache.clear().then(() => true, () => false);
        const response = await browser.fetch('/api/logout', { method: 'POST' }).catch(() => null);
        if (!cleared || !response?.ok) throw new DataError('unavailable', 'Could not finish disconnecting');
      });
    },
  };
}

type Queue = <T>(work: () => Promise<T>) => Promise<T>;

/** One operation at a time, across tabs where the browser allows, because a refresh token only works once. */
function createQueue(locks: LockManager | undefined): Queue {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>) => {
    const next = last.then(async (): Promise<T> => (locks ? await locks.request('tidemark-session', work) : work()));
    last = next.catch(() => undefined);
    return next;
  };
}

export const data: Source = createDataSource({
  fetch: (url, init) => fetch(url, init),
  sleep,
  indexedDB: offered(() => globalThis.indexedDB),
  locks: offered(() => globalThis.navigator?.locks),
  channel: offered(() => globalThis.BroadcastChannel && new BroadcastChannel('tidemark')),
  goTo: (url) => location.assign(url),
});
