// Every number and date on a poster comes from here.
import { edgeAt, firstReached, isReached, tideAt } from '../engine';
import { endsOf } from '../map/frame';
import { breaks, coverage, lastDone, liftState, tideWindow } from '../insights';
import type { Break, Coverage, LiftState } from '../insights/types';
import type { Coast, Corner, Lift, Units, Workout } from '../types';

export const DAY = 86_400_000;
const KG_PER_LB = 0.45359237;
export const CHARTING_DAYS = 3;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Calendar day in the viewer's time zone, as a day number. The same rule as the engine. */
export const dayOf = (t: number) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
/** Dates and counts use no-break spaces, so a line never ends inside one. */
export const dateText = (t: number) => { const d = new Date(t); return `${d.getDate()}\u00a0${MONTHS[d.getMonth()]}\u00a0${d.getFullYear()}`; };
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')}\u00a0${n === 1 ? one : many}`;

/** Quarter steps such as 1.25 stay exact; anything else shows one decimal. The same rule as the map. */
export function weightText(kg: number, units: Units): string {
  const value = units === 'kg' ? kg : kg / KG_PER_LB;
  const quarter = Math.round(value * 4) / 4;
  return String(Math.abs(value - quarter) < 0.006 ? quarter : Math.round(value * 10) / 10);
}

/** "in the 14 days to 24 Dec 2026". A poster is read long after it was made, so "the last 14 days" would soon be false. */
/** The same words in the key of every poster. */
export const LATELY = { blue: (days: number | string, t: number) => `Lately, the ${days}\u00a0days to ${dateText(t)}`, green: 'Before, not lately' } as const;

export const windowText = (days: number | string, t: number) => `in the ${days}\u00a0days to ${dateText(t)}`;

export const columnOf = (weights: number[], kg: number) => Math.max(0, weights.findLastIndex(w => w <= kg));

/** Best reps at each weight or heavier. */
export const heightsOf = (edge: Corner[], weights: number[]) => weights.map(w => edge.find(c => c.kg >= w)?.reps ?? 0);

/** How many sets were logged at one spot, and whether it lies under the current tide. */
export interface Sounding { column: number; reps: number; sets: number; wet: boolean }
export interface DatedCorner { corner: Corner; column: number; t: number }
/** `years` is empty for a line at the end of a month. */
export interface Tideline { label: string; years: number[]; heights: number[] }

export interface LiftFacts {
  lift: Lift; state: LiftState; window: number; coverage: Coverage;
  mark: number[]; tide: number[]; soundings: Sounding[];
  days: number; firstT: number; lastT: number;
  /** The last time it was done at all, and whether that can be without a weight, which is on no map. */
  lastDone: number; mixed: boolean;
  corners: DatedCorner[];
  /** The newest corner of the high-water mark that counts as new ground. */
  latest: DatedCorner | null;
  /** Day numbers. New ground needs three earlier training days, as everywhere in the product. */
  trained: Set<number>; newGround: Set<number>;
}

/** Null when nothing was logged by `t`. */
export function liftFacts(lift: Lift, coast: Coast, t: number): LiftFacts | null {
  const marks = lift.marks.filter(m => m.t <= t);
  if (!marks.length) return null;
  const { weights } = lift;
  const window = tideWindow(lift, t);
  const tide = heightsOf(tideAt(lift, t, window), weights);
  const cells = new Map<string, Sounding>();
  const earlierDays = new Map<number, number>();
  for (const m of marks) {
    const column = columnOf(weights, m.kg);
    const key = `${column}:${m.reps}`;
    const cell = cells.get(key) ?? { column, reps: m.reps, sets: 0, wet: m.reps <= tide[column]! };
    cells.set(key, cell);
    cell.sets++;
    const day = dayOf(m.t);
    if (!earlierDays.has(day)) earlierDays.set(day, earlierDays.size);
  }

  const events = lift.events.filter(e => e.t <= t);
  const isNew = (at: number) => earlierDays.get(dayOf(at))! >= CHARTING_DAYS;
  const edge = edgeAt(lift, t);
  const corners = edge.map(corner => {
    const event = events.findLast(e => e.corner.kg === corner.kg && e.corner.reps === corner.reps)!;
    return { corner, column: columnOf(weights, corner.kg), t: event.t };
  });

  return {
    lift, state: liftState(lift, coast, t), window, coverage: coverage(lift, t),
    mark: heightsOf(edge, weights), tide,
    soundings: [...cells.values()],
    days: earlierDays.size, firstT: marks[0]!.t, lastT: marks.at(-1)!.t, lastDone: lastDone(lift, t)!, mixed: lift.bare.length > 0, corners,
    latest: corners.filter(c => isNew(c.t)).reduce<DatedCorner | null>((a, c) => (!a || c.t >= a.t ? c : a), null),
    trained: new Set(earlierDays.keys()), newGround: new Set(events.filter(e => isNew(e.t)).map(e => dayOf(e.t))),
  };
}

/** Older high-water lines: the last few year ends, or one month end about half way through a first year. */
export function tidelineDates(firstT: number, t: number, limit: number): { t: number; label: string; year?: number }[] {
  const [first, now] = [new Date(firstT).getFullYear(), new Date(t).getFullYear()];
  const dates: { t: number; label: string; year?: number }[] = [];
  for (let year = first; year < now; year++) dates.push({ t: new Date(year + 1, 0, 1).getTime() - 1, label: `End of ${year}`, year });
  if (!dates.length && t - firstT > 90 * DAY) {
    const half = new Date(firstT + (t - firstT) / 2);
    const end = new Date(half.getFullYear(), half.getMonth() + 1, 1).getTime() - 1;
    if (end < t) dates.push({ t: end, label: `End of ${MONTHS[half.getMonth()]} ${half.getFullYear()}` });
  }
  return dates.slice(-limit);
}

/** Year ends that differ from the mark at `t`. Years that ended on the same line share it. */
export function tidelines(lift: Lift, t: number, limit: number): Tideline[] {
  const same = (a: number[], b: number[]) => a.every((h, i) => h === b[i]);
  const at = (when: number) => heightsOf(edgeAt(lift, when), lift.weights);
  const now = at(t);
  const lines: Tideline[] = [];
  for (const { t: end, label, year } of tidelineDates(lift.firstT, t, limit)) {
    const heights = at(end);
    if (heights[0] === 0 || same(heights, now)) continue;
    const previous = lines.at(-1);
    const years = [...(previous && same(previous.heights, heights) ? lines.pop()!.years : []), ...(year ? [year] : [])];
    lines.push({ label: years.length > 0 ? endsOf(years) : label, years, heights });
  }
  return lines;
}

/** The first year drawn, when `drawn` leaves older year ends out that also differ. Otherwise null. */
export function linesSince(lift: Lift, t: number, drawn: Tideline[]): number | null {
  const [first] = drawn;
  const [oldest] = tidelines(lift, t, Infinity);
  return first?.years[0] !== undefined && oldest!.years[0]! < first.years[0] ? first.years[0] : null;
}

export interface CoastFacts {
  /** Lifts on the sheet, most trained first, retired lifts last. */
  shown: LiftFacts[];
  /** Lifts with at least one mapped set by `t`. */
  mapped: number;
  /** Of all mapped lifts, how many are retired. The rest are in use. */
  retired: number;
  /** Of the lifts shown, and of all mapped lifts, how many the current tide reaches. */
  wet: number; wetAnywhere: number;
  workouts: number; firstT: number; lastT: number;
  pause: { day: number; days: number; ongoing: boolean; from: number; to: number } | null;
  trained: Set<number>; newGround: Set<number>;
}

function workoutTimes(workouts: Workout[], t: number): number[] {
  return [...new Map(workouts.map(w => [w.id, Date.parse(w.start)])).values()].filter(at => at <= t).sort((a, b) => a - b);
}

function pauseAt(all: Break[], t: number): CoastFacts['pause'] {
  const found = all.find(b => t > b.from && (b.ongoing ? t <= b.to : dayOf(t) < dayOf(b.to)));
  const day = found ? dayOf(t) - dayOf(found.from) : 0;
  return found && day > 0 ? { day, days: found.days, ongoing: found.ongoing, from: found.from, to: found.to } : null;
}

export function coastFacts(coast: Coast, workouts: Workout[], t: number, limit: number): CoastFacts {
  const all = coast.lifts.map(lift => liftFacts(lift, coast, t)).filter(f => f !== null);
  const known = all.filter(f => f.days >= CHARTING_DAYS);
  const pool = known.length >= 3 ? known : all;
  const retired = (f: LiftFacts) => Number(f.state === 'retired');
  const shown = [...pool].sort((a, b) => retired(a) - retired(b) || b.days - a.days).slice(0, limit);
  const isWet = (f: LiftFacts) => f.tide[0]! > 0;
  const times = workoutTimes(workouts, t);
  return {
    shown, mapped: all.length, retired: all.filter(retired).length, wet: shown.filter(isWet).length, wetAnywhere: all.filter(isWet).length,
    workouts: times.length, firstT: times[0] ?? t, lastT: times.at(-1) ?? t,
    // Read from the full history, so a past break is given its full length.
    pause: pauseAt(breaks(workouts, Math.max(t, coast.lastT)), t),
    trained: new Set(times.map(dayOf)), newGround: new Set(all.flatMap(f => [...f.newGround])),
  };
}

/**
 * One session's set on one lift. Pass the set the page's headline names. Without `set` it is the heaviest set, and once
 * new ground can be called, the heaviest set that took some, drop sets last.
 */
export interface Moment { workoutId: string; set?: Corner }

export interface MomentFacts {
  t: number; corner: Corner; column: number;
  /** `new`: never done before. `level`: on the high-water mark as it stood. `inside`: below it. `charting`: too early to call. */
  kind: 'new' | 'level' | 'inside' | 'charting';
  /** The high-water mark just before this session, as best reps at each weight. */
  before: number[];
  /** Weight and rep combinations this session reached for the first time. */
  gained: number;
  /** What stood before: the most reps at this weight or heavier, or, when it had never been this heavy, the heaviest set. */
  previous: { corner: Corner; t: number; sameWeight: boolean } | null;
  /** When this weight and rep count was first matched or beaten, and whether by exactly this set. */
  first: { t: number; exact: boolean };
  /** This session's place among the lift's training days. */
  day: number;
}

/** Null when the lift has no mapped set in that session. */
export function momentFacts(lift: Lift, { workoutId, set }: Moment): MomentFacts | null {
  const today = lift.marks.filter(m => m.workoutId === workoutId);
  if (!today.length) return null;
  const { weights, events } = lift;
  const t = today[0]!.t;
  // Two sessions can share a start time. The engine then orders them by id.
  const edgeBefore = events.findLast(e => e.t < t || (e.t === t && e.workoutId < workoutId))?.edge ?? [];
  const edgeAfter = events.findLast(e => e.t < t || (e.t === t && e.workoutId <= workoutId))?.edge ?? [];
  const [before, after] = [heightsOf(edgeBefore, weights), heightsOf(edgeAfter, weights)];

  const cellOf = ({ kg, reps }: Corner) => { const column = columnOf(weights, kg); return { column, corner: { kg: weights[column]!, reps } }; };
  type Cell = ReturnType<typeof cellOf>;
  const same = (a: Cell, b: Cell) => a.column === b.column && a.corner.reps === b.corner.reps;
  const earlier = new Set(lift.marks.map(m => dayOf(m.t)).filter(day => day < dayOf(t))).size;
  const charting = earlier < CHARTING_DAYS;
  const rank = ({ column, corner, drop }: Cell & { drop: boolean }) => (charting || corner.reps <= before[column]! ? 0 : drop ? 1 : 2);
  const cells = today.map(m => ({ ...cellOf(m), drop: m.type === 'dropset' }))
    .sort((a, b) => rank(b) - rank(a) || b.corner.kg - a.corner.kg || b.corner.reps - a.corner.reps);
  const asked = set && cellOf(set);
  const cell = (asked && cells.find(c => same(c, asked))) ?? cells[0]!;
  const { column, corner } = cell;

  const kind = charting ? 'charting'
    : !isReached(edgeBefore, corner.kg, corner.reps) ? 'new'
    : edgeBefore.some(c => c.kg === corner.kg && c.reps === corner.reps) ? 'level' : 'inside';
  const sameWeight = before[column]! > 0;
  const best = sameWeight ? { kg: corner.kg, reps: before[column]! } : edgeBefore.at(-1);
  const first = firstReached(lift, corner.kg, corner.reps, t)!.mark;
  return {
    t, corner, column, kind, before, day: earlier + 1,
    gained: after.reduce((sum, h, i) => sum + h - before[i]!, 0),
    previous: best ? { corner: best, t: firstReached(lift, best.kg, best.reps, t)!.mark.t, sameWeight } : null,
    first: { t: first.t, exact: same(cellOf(first), cell) },
  };
}
