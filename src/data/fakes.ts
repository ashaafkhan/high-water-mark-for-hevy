import type { WorkoutEvent } from '../../api/_lib/clean';
import type { Workout } from '../types';

export function workout(n: number, title = `Workout ${n}`): Workout {
  const start = new Date(Date.UTC(2026, 0, 1, 18) + n * 86_400_000).toISOString();
  return { id: `w${n}`, title, start, end: start, exercises: [] };
}

/** Stands in for the /api functions. Workouts and events are listed newest first, as Hevy does. */
export class FakeServer {
  username: string | null = 'ann';
  signedIn = true;
  workouts: Workout[] = [];
  events: WorkoutEvent[] = [];
  /** Statuses to answer with before behaving normally, matched by the start of the path. */
  failures: { path: string; status: number }[] = [];
  readonly calls: string[] = [];
  /** Runs just before each answer, to change things halfway through a load. */
  beforeAnswer: (url: string) => void = () => {};
  inFlight = 0;
  mostInFlight = 0;
  retriesInFlight = 0;
  mostRetriesInFlight = 0;
  private readonly failed = new Set<string>();

  readonly fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    this.calls.push(url);
    this.inFlight++;
    this.mostInFlight = Math.max(this.mostInFlight, this.inFlight);
    const isRetry = this.failed.has(url);
    if (isRetry) this.mostRetriesInFlight = Math.max(this.mostRetriesInFlight, ++this.retriesInFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    this.inFlight--;
    if (isRetry) this.retriesInFlight--;
    init?.signal?.throwIfAborted();

    const failure = this.failures.findIndex(({ path }) => url.startsWith(path));
    if (failure >= 0) {
      this.failed.add(url);
      return new Response(null, { status: this.failures.splice(failure, 1)[0]!.status });
    }
    this.beforeAnswer(url);
    return this.answer(new URL(url, 'http://localhost'));
  };

  private answer({ pathname, searchParams }: URL): Response {
    if (pathname === '/sample.json') return Response.json([workout(1)]);
    if (pathname === '/api/logout') {
      this.signedIn = false;
      return Response.json({ ok: true });
    }
    if (pathname === '/api/session') {
      return Response.json(this.signedIn ? { mode: 'connected', username: this.username } : { mode: 'signed-out', connectOpen: true });
    }
    if (!this.signedIn) return Response.json({ error: 'signed-out' }, { status: 401 });
    if (pathname === '/api/count') return Response.json({ count: this.workouts.length });
    const page = Number(searchParams.get('page'));
    const field = pathname === '/api/events' ? 'events' : 'workouts';
    const items = this[field];
    return Response.json({ page, pageCount: Math.ceil(items.length / 10), [field]: items.slice((page - 1) * 10, page * 10) });
  }
}

/** Just enough IndexedDB for the cache: one database, one store, transactions that always commit. */
export class FakeIndexedDB {
  readonly stored = new Map<string, unknown>();
  failWrites = false;
  failOpens = 0;

  open() {
    if (this.failOpens > 0) {
      this.failOpens--;
      return this.failedRequest();
    }
    const store = {
      getAll: () => this.request(structuredClone([...this.stored.values()])),
      put: (value: unknown, key: string) => void this.stored.set(key, structuredClone(value)),
      clear: () => this.stored.clear(),
    };
    const transaction = (_name: string, mode = 'readonly') => {
      if (mode === 'readwrite' && this.failWrites) throw new Error('Storage is full');
      const running = { objectStore: () => store, oncomplete: () => {} };
      setTimeout(() => running.oncomplete());
      return running;
    };
    return this.request({ transaction, createObjectStore: () => store });
  }

  get factory() {
    return this as unknown as IDBFactory;
  }

  private failedRequest() {
    const request = { error: new Error('Could not open'), onerror: () => {} };
    setTimeout(() => request.onerror());
    return request;
  }

  private request<T>(result: T) {
    const request = { result, onsuccess: () => {} };
    setTimeout(() => request.onsuccess());
    return request;
  }
}
