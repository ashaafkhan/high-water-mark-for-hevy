export type DataErrorKind = 'signed-out' | 'busy' | 'unavailable';

export class DataError extends Error {
  readonly kind: DataErrorKind;
  constructor(kind: DataErrorKind, message: string) {
    super(message);
    this.name = 'DataError';
    this.kind = kind;
  }
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;
export interface GetOptions {
  signal?: AbortSignal;
  /** How many rate limits to wait out before giving up. */
  patience?: number;
}
export type GetJson = <T>(url: string, options?: GetOptions) => Promise<T>;

interface Outcome { status: number; body: unknown; retryAfter: number | null }

// Hevy's limit is a fixed five-minute window with no Retry-After, so the waits together outlast it.
const BUSY_WAITS = [2, 4, 8, 16, 30, 60, 60, 60, 60, 60].map((s) => s * 1000);
const FAILURE_WAITS = [500, 1500, 4000];
const LONGEST_WAIT = 300_000;
const NO_CONNECTION = 0;
/** A web page where data should be, as when the site is served without its functions. */
const NOT_JSON = 406;

export function createGetJson(fetch: Fetch, sleep: Sleep): GetJson {
  let lastRetry: Promise<unknown> = Promise.resolve();

  /** The token may have expired during the wait, so retries go one at a time: only one can renew it. */
  const retry = (url: string, signal?: AbortSignal) => {
    const next = lastRetry.then(() => attempt(fetch, url, signal));
    lastRetry = next.catch(() => undefined);
    return next;
  };

  return async <T>(url: string, { signal, patience = BUSY_WAITS.length }: GetOptions = {}): Promise<T> => {
    let busy = 0;
    let failures = 0;
    let outcome = await attempt(fetch, url, signal);
    while (outcome.status !== 200) {
      const { status, retryAfter } = outcome;
      if (status === 401) throw new DataError('signed-out', 'The Hevy session has ended');
      if (status === 429) {
        const wait = BUSY_WAITS[busy++];
        if (wait === undefined || busy > patience) throw new DataError('busy', 'Hevy is limiting requests');
        await sleep(retryAfter ?? wait * (1 + Math.random() / 4), signal);
      } else {
        const wait = FAILURE_WAITS[failures++];
        const retryable = status === NO_CONNECTION || status >= 500;
        if (!retryable || wait === undefined) throw new DataError('unavailable', `Request failed (${status || 'no connection'})`);
        await sleep(wait, signal);
      }
      outcome = await retry(url, signal);
    }
    return outcome.body as T;
  };
}

async function attempt(fetch: Fetch, url: string, signal?: AbortSignal): Promise<Outcome> {
  signal?.throwIfAborted();
  try {
    const response = await fetch(url, { signal, cache: 'no-store', headers: { accept: 'application/json' } });
    const isJson = response.headers.get('content-type')?.includes('json');
    if (response.status === 200 && !isJson) return { status: NOT_JSON, body: null, retryAfter: null };
    const seconds = Number(response.headers.get('retry-after'));
    return {
      status: response.status,
      body: response.status === 200 ? await response.json() : null,
      retryAfter: seconds > 0 ? Math.min(seconds * 1000, LONGEST_WAIT) : null,
    };
  } catch {
    signal?.throwIfAborted();
    return { status: NO_CONNECTION, body: null, retryAfter: null };
  }
}

export const sleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
  });
