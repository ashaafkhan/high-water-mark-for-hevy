import { read, write } from './prefs';

/**
 * Sets hidden from the maps. Their ids contain Hevy workout ids, so this record follows the same rules as the saved
 * history: one account, 30 days without a sync, and gone when the connection ends.
 * `at` is the last successful sync.
 */
export interface HiddenRecord { account: string | null; at: number; hidden: string[]; kept: string[] }

const OWN = 'hwm.sets';
const SAMPLE = 'hwm.sets.sample';
export const KEEP_MS = 30 * 86_400_000;

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === 'string');
const isRecord = (v: unknown): v is HiddenRecord => {
  const r = v as HiddenRecord | null;
  return typeof r === 'object' && r !== null && typeof r.at === 'number'
    && (r.account === null || typeof r.account === 'string') && isStrings(r.hidden) && isStrings(r.kept);
};

/** `syncedAt` is null when Hevy could not be asked, so the 30 days keep running from the sync before. */
export function loadHidden(sample: boolean, account: string | null, now: number, syncedAt: number | null): HiddenRecord {
  const saved = read(sample ? SAMPLE : OWN, isRecord);
  const usable = saved && (sample || (saved.account === account && now - saved.at <= KEEP_MS));
  return usable ? { ...saved, at: syncedAt ?? saved.at } : { account, at: syncedAt ?? now, hidden: [], kept: [] };
}

/** Without a username there is no telling whose sets these are, so nothing is kept. The same rule as the saved history. False when nothing was stored. */
export function saveHidden(sample: boolean, record: HiddenRecord): boolean {
  if (sample) return write(SAMPLE, record.hidden.length + record.kept.length > 0 ? record : null);
  return record.account !== null && write(OWN, record);
}
/** The record as another tab may have left it since `mine` was stored. */
export function latestHidden(sample: boolean, mine: HiddenRecord): HiddenRecord {
  const saved = read(sample ? SAMPLE : OWN, isRecord);
  return saved && (sample || saved.account === mine.account) ? { ...saved, at: Math.max(saved.at, mine.at) } : { ...mine, hidden: [], kept: [] };
}
/** Runs whenever a connection ends. The choices made in the sample go too, so nothing of the visitor is left. */
export function clearHidden(): void {
  write(OWN, null);
  write(SAMPLE, null);
}
/** Runs on every opening, connected or not, so an old record never waits for a login. */
export function expireHidden(now: number): void {
  const saved = read(OWN, isRecord);
  if (!saved || now - saved.at > KEEP_MS) write(OWN, null);
}

/** Set while a disconnect waits for a connection to remove the cookie. It holds nothing about the visitor. */
const LEAVING = 'hwm.disconnect';
export const wantsToLeave = () => read(LEAVING, (v): v is true => v === true) !== null;
export const rememberLeaving = (on: boolean) => void write(LEAVING, on || null);

/** The account last opened in this browser. Tells a first visit from a connection that has ended. */
export const lastAccount = () => read(OWN, isRecord)?.account ?? null;
export const isOwnRecord = (key: string | null) => key === OWN;
export const isSampleRecord = (key: string | null) => key === SAMPLE;
