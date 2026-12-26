import type { Workout } from '../types';

export interface History { workouts: Workout[]; syncedAt: number }
export interface SavedHistory extends History { account: string }

export interface Cache {
  /** Whatever was last saved. A copy that is too old to keep or damaged is deleted instead. */
  load(): Promise<SavedHistory | null>;
  /** Keeps one account at a time: saving replaces whatever was there. */
  save(history: SavedHistory): Promise<void>;
  clear(): Promise<void>;
}

const STORE = 'history';
const KEEP_MS = 30 * 24 * 3600_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isListOf = (v: unknown, check: (item: Record<string, unknown>) => boolean) => Array.isArray(v) && v.every((item) => isObject(item) && check(item));
const isNumberOrNull = (v: unknown) => v === null || typeof v === 'number';
/** What the maps read must be there. Without this check a damaged copy would stop every page of the account. */
const isHistory = (v: unknown): v is SavedHistory => isObject(v) && typeof v.account === 'string' && typeof v.syncedAt === 'number'
  && isListOf(v.workouts, (w) => typeof w.id === 'string' && typeof w.title === 'string' && typeof w.start === 'string'
    && isListOf(w.exercises, (e) => typeof e.title === 'string'
      && isListOf(e.sets, (s) => typeof s.type === 'string' && isNumberOrNull(s.kg) && isNumberOrNull(s.reps))));

/** Falls back to memory whenever IndexedDB is missing, blocked or full. */
export function createCache(idb: IDBFactory | undefined): Cache {
  let memory: SavedHistory | null = null;
  let opening: Promise<IDBDatabase | null> | null = null;
  const reopenNextTime = () => (opening = null);
  const database = () =>
    (opening ??= open(idb, reopenNextTime).catch((error: unknown) => {
      reopenNextTime();
      throw error;
    }));

  async function clear() {
    memory = null;
    const db = await database();
    if (db) await write(db, (store) => store.clear());
  }

  async function readDisk(): Promise<SavedHistory | null> {
    const db = await database();
    if (!db) return null;
    const [saved] = await settled<SavedHistory[]>(db.transaction(STORE).objectStore(STORE).getAll());
    return saved ?? null;
  }

  return {
    clear,

    async load() {
      const saved = memory ?? (await readDisk().catch(() => null));
      if (!saved || (isHistory(saved) && Date.now() - saved.syncedAt <= KEEP_MS)) return saved;
      await clear().catch(() => undefined);
      return null;
    },

    async save(history) {
      memory = history;
      const db = await database().catch(() => null);
      if (!db) return;
      try {
        await write(db, (store) => {
          store.clear();
          store.put(history, history.account);
        });
      } catch {
        await write(db, (store) => store.clear()).catch(() => undefined);
      }
    },
  };
}

/** Null means the browser offers no storage at all. A failure to open it is an error, as history may still be there. */
async function open(idb: IDBFactory | undefined, onClose: () => void): Promise<IDBDatabase | null> {
  const request = requestDatabase(idb);
  if (!request) return null;
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  const db = await settled(request);
  db.onclose = onClose;
  return db;
}

function requestDatabase(idb: IDBFactory | undefined): IDBOpenDBRequest | null {
  try {
    return idb?.open('tidemark', 1) ?? null;
  } catch {
    return null;
  }
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function write(db: IDBDatabase, change: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    change(transaction.objectStore(STORE));
  });
}