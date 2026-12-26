// New ground beside the usual records: heaviest weight, biggest set volume and best estimated max. Pure, so each claim can be tested.
import type { Coast, Corner, Lift, Mark, Units } from '../types';
import { effort, engine } from './adapters/engine';
import type { Lead } from './adapters/insights';
import type { Book } from './book';
import { count, dayOf, plural, setText } from './format';

/** New ground is only claimed once a lift was trained on this many earlier days. */
const CHARTING_DAYS = 3;
const KG_TOLERANCE = 0.05;
/** What rounding does to one weight. 135 lb × 8 and 120 lb × 9 are the same volume, but not once both are stored in kilograms. */
const ROUNDING = 0.01;

export interface UsualRecords {
  /** Whether the corner beat every set of the earlier sessions. A tie does not. Possible typos are not compared with. */
  heaviest: boolean; volume: boolean; estimate: boolean;
  /**
   * Most reps before at that weight or heavier, null when there were none. It counts every set on the map, possible typos too,
   * so that it never differs from the line on the map and from "Until then the most at ...".
   */
  mostBefore: number | null;
}

/** The engine's rule: near-equal weights count as the lightest of them. */
const cornerOf = (lift: Lift, { kg, reps }: Corner): Corner => ({ kg: lift.weights.findLast(w => w <= kg) ?? kg, reps });
const volume = ({ kg, reps }: Corner) => kg * reps;
/** A long history asks for the same corners once for every new set. */
const corners = new WeakMap<Lift, Corner[]>();
function cornersOf(lift: Lift): Corner[] {
  let found = corners.get(lift);
  if (!found) corners.set(lift, found = lift.marks.map(m => cornerOf(lift, m)));
  return found;
}
const heavierBy = ({ kg, reps }: Corner, step: number): Corner => ({ kg: kg + step, reps });
/** 0 when there is nothing. A long history has too many sets to spread into Math.max. */
const most = (sets: Corner[], of: (set: Corner) => number) => sets.reduce((top, set) => Math.max(top, of(set)), 0);

/** A corner, and what the earlier sessions of the lift had come to when this session began. */
function compare(lift: Lift, corner: Corner, workoutId: string) {
  const own = cornerOf(lift, corner);
  const start = lift.marks.findIndex(m => m.workoutId === workoutId);
  const earlier = start < 0 ? lift.marks : lift.marks.slice(0, start);
  const all = cornersOf(lift).slice(0, earlier.length);
  const sure = lift.suspects.length === 0 ? all : all.filter((_, i) => !lift.suspects.includes(earlier[i]!));
  // The engine's effort is the Epley formula: kg × (1 + reps / 30).
  return { own, all, best: { kg: most(sure, c => c.kg), volume: most(sure, volume), estimate: most(sure, effort) } };
}

/** Compares a corner that this session added with every earlier session of the lift. */
export function usualRecords(lift: Lift, corner: Corner, workoutId: string): UsualRecords {
  const { own, all, best } = compare(lift, corner, workoutId);
  return {
    heaviest: own.kg > best.kg + KG_TOLERANCE,
    volume: volume(heavierBy(own, -ROUNDING)) > best.volume,
    estimate: effort(heavierBy(own, -ROUNDING)) > best.estimate,
    mostBefore: most(all.filter(c => c.kg + KG_TOLERANCE >= own.kg), c => c.reps) || null,
  };
}

/** True when the corner equals an earlier best, so that "not the heaviest" would be wrong. */
function isLevel(lift: Lift, corner: Corner, workoutId: string): boolean {
  const { own, best } = compare(lift, corner, workoutId);
  return own.kg + KG_TOLERANCE >= best.kg || volume(heavierBy(own, ROUNDING)) >= best.volume || effort(heavierBy(own, ROUNDING)) >= best.estimate;
}

/** New ground that none of the three usual records shows. */
export const isQuiet = ({ heaviest, volume, estimate }: UsualRecords) => !heaviest && !volume && !estimate;

// ---------- The whole history ----------

export interface QuietSessions {
  /** Sessions where no set that took new ground was a usual record. */
  quiet: number;
  /** Sessions that took new ground. */
  total: number;
  /** The latest quiet one. */
  latestId: string | null;
}

/** The sessions where this lift took new ground, and whether all of it was quiet. A possible typo takes none. */
function groundOf(lift: Lift): { id: string; quiet: boolean }[] {
  const sessions = new Map<string, Mark[]>();
  for (const mark of lift.marks) sessions.set(mark.workoutId, [...(sessions.get(mark.workoutId) ?? []), mark]);
  const edges = new Map(lift.events.map(e => [e.workoutId, e.edge]));
  const days = new Set<number>();
  let edge: Corner[] = [];
  return [...sessions].flatMap(([id, sets]) => {
    const day = dayOf(sets[0]!.t);
    const called = days.size - Number(days.has(day)) >= CHARTING_DAYS;
    const fresh = called ? sets.filter(m => !lift.suspects.includes(m) && !engine.isReached(edge, m.kg, m.reps)) : [];
    days.add(day);
    edge = edges.get(id) ?? edge;
    return fresh.length > 0 ? [{ id, quiet: fresh.every(m => isQuiet(usualRecords(lift, m, id))) }] : [];
  });
}

/** Hiding a set or judging one right gives the book another coast, so an old count is never read again. */
const counted = new WeakMap<Coast, QuietSessions>();

export function quietSessions({ coast, sessions }: Pick<Book, 'coast' | 'sessions'>): QuietSessions {
  let found = counted.get(coast);
  if (!found) {
    /** For each session that took new ground, whether every lift that took it did so quietly. */
    const taken = new Map<string, boolean>();
    for (const { id, quiet } of coast.lifts.flatMap(groundOf)) taken.set(id, quiet && taken.get(id) !== false);
    const quiet = sessions.filter(id => taken.get(id));
    found = { quiet: quiet.length, total: taken.size, latestId: quiet[0] ?? null };
    counted.set(coast, found);
  }
  return found;
}

// ---------- Words ----------

/** For the start page and All lifts. Null when there is nothing to tell, or fewer than `least` sessions took new ground. */
export function quietWords({ quiet, total }: QuietSessions, least = 1): string | null {
  if (quiet === 0 || total < least) return null;
  return `${plural(total, 'session')} took new ground. In ${quiet === total ? 'all' : count(quiet)} of them, none of those sets was a new best for weight, set volume or estimated max.`;
}

export const QUIET_LINE = 'Not the heaviest set on this lift, the biggest set volume or the best estimated max.';
/** For a set that equals an earlier best, as more reps at the heaviest weight do. */
export const LEVEL_LINE = 'This set is no new best for weight, set volume or estimated max.';

/**
 * The extra line under a headline about new ground. Null when the named set was a usual record, or may be a typo.
 * Also null when a set named after it was a usual record, since the two would read as a contradiction.
 */
export function quietLine(lift: Lift, lead: Lead): string | null {
  if (lead.kind !== 'new-ground' || lift.suspects.includes(lead.set)) return null;
  const { set } = lead;
  if (![set, ...lead.alsoNew].every(m => isQuiet(usualRecords(lift, m, m.workoutId)))) return null;
  return isLevel(lift, set, set.workoutId) ? LEVEL_LINE : QUIET_LINE;
}

/** True when the most reps before were only ever done at a heavier weight. */
function wasHeavier(lift: Lift, corner: Corner, reps: number, workoutId: string): boolean {
  const { own, all } = compare(lift, corner, workoutId);
  return !all.some(c => c.kg === own.kg && c.reps === reps);
}

/** What a row of the "New ground" list says. `corners` are all the new corners of the lift in that session, lightest first. */
export function newGroundFact(lift: Lift, corners: Corner[], workoutId: string, units: Units): string {
  return corners.slice(0, 2).map(corner => {
    const { mostBefore } = usualRecords(lift, corner, workoutId);
    // Only the last corner is the heaviest set. A lighter one of the same day was passed on that day.
    const before = mostBefore !== null ? `before that ${plural(mostBefore, 'rep')}${wasHeavier(lift, corner, mostBefore, workoutId) ? ' with more weight' : ''}` : corner === corners.at(-1) ? 'heaviest yet' : 'heavier than before';
    return `${setText(corner, units)}, ${before}`;
  }).join('; ');
}
