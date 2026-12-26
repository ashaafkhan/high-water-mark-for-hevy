import { effort, firstReached, harderSets, isReached, sessionReport } from '../engine';
import type { Coast, Corner, Lift, Mark, SessionReport, Workout } from '../types';
import type { AtWeight, Break, Coverage, Easier, Insights, Lead, LiftState, TidePoint } from './types';

const DAY_MS = 86_400_000;
const BREAK_DAYS = 14;
const RETIRED_DAYS = 60;
const CHARTING_DAYS = 3;
/** An old mark is worth a headline only when it is at least this old. */
const NOTABLE_DAYS = 60;
const MIN_WINDOW = 14;
const MAX_WINDOW = 28;

/** Calendar day in the viewer's time zone, as a day number. The same rule as the engine. */
function dayOf(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

/** Items are in time order. Returns how many have t <= the given time. */
function countUntil(items: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------- Index of a lift, built once per Lift object ----------

/** `t` is the first set of the day. `window` is the tide window from then until the next training day. */
interface TrainingDay { t: number; day: number; window: number }
interface LiftIndex {
  days: TrainingDay[];
  /** For each mark, the column of its weight in `lift.weights`. */
  columns: Int32Array;
  /** For each edge event, how many combinations were reached just after it. */
  reached: Int32Array;
  /** Reused between calls, always cleared before use. */
  heights: Float64Array;
}

function insertSorted(sorted: number[], value: number): void {
  let i = sorted.length;
  sorted.push(value);
  for (; i > 0 && sorted[i - 1]! > value; i--) sorted[i] = sorted[i - 1]!;
  sorted[i] = value;
}

function trainingDays(marks: Mark[]): TrainingDay[] {
  const days: TrainingDay[] = [];
  const gaps: number[] = [];
  for (const { t } of marks) {
    const day = dayOf(t);
    const last = days.at(-1);
    if (last?.day === day) continue;
    if (last) insertSorted(gaps, day - last.day);
    // Twice the median: the two middle gaps added together. With no gap yet, the widest window claims the least.
    const twice = gaps.length ? gaps[(gaps.length - 1) >> 1]! + gaps[gaps.length >> 1]! : MAX_WINDOW;
    days.push({ t, day, window: Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, twice)) });
  }
  return days;
}

/** The engine files near-equal weights under the lightest of them. */
function columnOf(weights: number[], kg: number): number {
  return Math.max(0, weights.findLastIndex(w => w <= kg));
}

/** Turns "best reps at each weight" into a count: a set at a heavier weight also reaches every lighter one. */
function countCombinations(heights: Float64Array): number {
  let total = 0;
  let best = 0;
  for (let i = heights.length - 1; i >= 0; i--) {
    best = Math.max(best, heights[i]!);
    total += Math.floor(best);
  }
  return total;
}

function countEdge(edge: Corner[], weights: number[]): number {
  const heights = new Float64Array(weights.length);
  for (const { kg, reps } of edge) heights[columnOf(weights, kg)] = reps;
  return countCombinations(heights);
}

const liftIndexes = new WeakMap<Lift, LiftIndex>();

function indexOf(lift: Lift): LiftIndex {
  let index = liftIndexes.get(lift);
  if (!index) {
    index = {
      days: trainingDays(lift.marks),
      columns: Int32Array.from(lift.marks, m => columnOf(lift.weights, m.kg)),
      reached: Int32Array.from(lift.events, e => countEdge(e.edge, lift.weights)),
      heights: new Float64Array(lift.weights.length),
    };
    liftIndexes.set(lift, index);
  }
  return index;
}

/**
 * Usual gap means the median, so one long break does not stretch it. A training day at `t` itself counts.
 * Before the second training day there is no gap to go by and the window is 28 days.
 */
function tideWindow(lift: Lift, t: number): number {
  const { days } = indexOf(lift);
  return days[countUntil(days, t) - 1]?.window ?? MAX_WINDOW;
}

/**
 * Combinations are the lift's own weights (`lift.weights`, the columns on its map) by whole reps.
 * The columns are the same at every `t`, so `reached` never falls. `covered` is `engine.tideAt` with this lift's tide window.
 */
function coverage(lift: Lift, t: number): Coverage {
  const { columns, reached, heights } = indexOf(lift);
  const { marks, events } = lift;
  heights.fill(0);
  const since = t - tideWindow(lift, t) * DAY_MS;
  for (let i = countUntil(marks, t) - 1; i >= 0 && marks[i]!.t > since; i--) {
    const column = columns[i]!;
    heights[column] = Math.max(heights[column]!, marks[i]!.reps);
  }
  return { covered: countCombinations(heights), reached: reached[countUntil(events, t) - 1] ?? 0 };
}

/** The most reps at this weight or heavier, the set that got there first, and the same count within the current tide. */
function atWeight(lift: Lift, kg: number, t: number): AtWeight | null {
  const { columns } = indexOf(lift);
  const column = columnOf(lift.weights, kg);
  const since = t - tideWindow(lift, t) * DAY_MS;
  let first: Mark | null = null;
  let lately = 0;
  for (let i = 0, end = countUntil(lift.marks, t); i < end; i++) {
    const mark = lift.marks[i]!;
    if (columns[i]! < column) continue;
    if (!first || mark.reps > first.reps) first = mark;
    if (mark.t > since) lately = Math.max(lately, mark.reps);
  }
  return first && { most: first.reps, first, lately: lately || null };
}

// ---------- States ----------

/** `active` runs in days since the first session, but no single gap adds more than 14: time off is not time spent training. */
interface ActiveDay { t: number; day: number; active: number }
const coastIndexes = new WeakMap<Coast, ActiveDay[]>();

/** Every workout counts as training, whatever is in it, as for the breaks. */
function activeDays(coast: Coast): ActiveDay[] {
  let days = coastIndexes.get(coast);
  if (!days) {
    days = [];
    for (const t of coast.starts) {
      const day = dayOf(t);
      const last = days.at(-1);
      if (last?.day !== day) days.push({ t, day, active: last ? last.active + Math.min(BREAK_DAYS, day - last.day) : 0 });
    }
    coastIndexes.set(coast, days);
  }
  return days;
}

/** The last time a lift was done by `t`, with a weight or without. Null when it had never been on a map by then. */
function lastDone(lift: Lift, t: number): number | null {
  const mapped = lift.marks[countUntil(lift.marks, t) - 1]?.t;
  return mapped === undefined ? null : Math.max(mapped, lift.bare.findLast(at => at <= t) ?? 0);
}

/**
 * Retired is checked first, so a lift tried once long ago is retired, not still charting.
 * Its 60 days are counted up to the lifter's latest session, with any one gap in training counting for 14 at most.
 * A break therefore never retires a lift by itself, and neither does the first session back. Nor is a lift retired
 * that is still done without a weight.
 */
function liftState(lift: Lift, coast: Coast, t: number): LiftState {
  const { days } = indexOf(lift);
  const count = countUntil(days, t);
  const last = lastDone(lift, t);
  if (last === null) return 'charting';
  const training = activeDays(coast);
  const latest = training[countUntil(training, t) - 1];
  const then = training[countUntil(training, last) - 1];
  if (latest && then && latest.active - then.active >= RETIRED_DAYS) return 'retired';
  if (count < CHARTING_DAYS) return 'charting';
  const lastMark = lift.marks[countUntil(lift.marks, t) - 1]!;
  return lastMark.t > t - tideWindow(lift, t) * DAY_MS ? 'active' : 'resting';
}

// ---------- Breaks and the tide line ----------

/** Times ascending. `days` counts calendar days from the last session before to the first session after. */
function gapsBetween(times: number[]): Break[] {
  const gaps: Break[] = [];
  for (let i = 1; i < times.length; i++) {
    const from = times[i - 1]!;
    const to = times[i]!;
    const days = dayOf(to) - dayOf(from);
    if (days >= BREAK_DAYS) gaps.push({ from, to, days, ongoing: false });
  }
  return gaps;
}

/** Every logged workout counts as training, whatever is in it. An ongoing break runs to `now`. */
function breaks(workouts: Workout[], now: number): Break[] {
  const times = timeline(workouts).map(w => w.t).filter(t => t <= now);
  const last = times.at(-1);
  if (last === undefined) return [];
  const current = gapsBetween([last, now]).map(gap => ({ ...gap, ongoing: true }));
  return [...gapsBetween(times), ...current];
}

/**
 * Every moment in (from, to] at which this lift's coverage can change: a training time, or a set leaving the tide.
 * Between two training days the window is fixed, so a set leaves exactly one window after it was done.
 */
function changesOf(lift: Lift, from: number, to: number): number[] {
  const { days } = indexOf(lift);
  const { marks } = lift;
  const times = new Set(marks.map(m => m.t));
  days.forEach(({ t: start, window }, i) => {
    const end = days[i + 1]?.t ?? Infinity;
    const stays = window * DAY_MS;
    for (let m = countUntil(marks, start - stays); m < marks.length && marks[m]!.t + stays < end; m++) times.add(marks[m]!.t + stays);
  });
  return [...times].filter(t => t > from && t <= to).sort((a, b) => a - b);
}

/**
 * The evenly spaced samples and the break edges, plus every moment the sum changes, so the line is never late.
 * Break edges are gaps of 14 days or more across the lifts given. Every change has a point on each side, one
 * millisecond apart, so lines drawn through the points step where the tide stepped and stay level in between.
 */
function tideLine(lifts: Lift[], from: number, to: number, points: number): TidePoint[] {
  if (!(from <= to) || !Number.isFinite(to - from)) return [];
  const times = new Set<number>();
  const count = from === to ? Math.min(1, points) : Math.floor(points);
  for (let i = 0; i < count; i++) times.add(count === 1 ? to : from + ((to - from) * i) / (count - 1));
  const trained = lifts.flatMap(lift => indexOf(lift).days.map(d => d.t)).sort((a, b) => a - b);
  for (const gap of gapsBetween(trained)) {
    for (const t of [gap.from, gap.to - 1, gap.to]) if (t >= from && t <= to) times.add(t);
  }

  // Each lift is asked only when it can have changed; the sum is carried from one moment to the next.
  const sum: Coverage = { covered: 0, reached: 0 };
  const changes = new Map<number, Coverage>();
  for (const lift of lifts) {
    let before = coverage(lift, from);
    sum.covered += before.covered;
    sum.reached += before.reached;
    for (const t of changesOf(lift, from, to)) {
      const after = coverage(lift, t);
      if (after.covered === before.covered && after.reached === before.reached) continue;
      const change = changes.get(t) ?? { covered: 0, reached: 0 };
      change.covered += after.covered - before.covered;
      change.reached += after.reached - before.reached;
      changes.set(t, change);
      before = after;
    }
  }
  if (points >= 1) {
    for (const [t, { covered, reached }] of changes) {
      if (covered === 0 && reached === 0) continue;
      times.add(t);
      if (t - 1 >= from) times.add(t - 1);
    }
  }
  const steps = [...changes].sort(([a], [b]) => a - b);
  let next = 0;
  return [...times].sort((a, b) => a - b).map(t => {
    for (; next < steps.length && steps[next]![0] <= t; next++) {
      sum.covered += steps[next]![1].covered;
      sum.reached += steps[next]![1].reached;
    }
    return { t, ...sum };
  });
}

// ---------- Sessions ----------

/** The engine's order: last copy of a repeated id, unreadable dates dropped, oldest first. */
function timeline(workouts: Workout[]): { id: string; t: number }[] {
  return [...new Map(workouts.map(w => [w.id, w])).values()]
    .map(({ id, start }) => ({ id, t: Date.parse(start) }))
    .filter(({ t }) => Number.isFinite(t))
    .sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
}

function sessionIds(workouts: Workout[]): string[] {
  return timeline(workouts).map(w => w.id).reverse();
}

/** One lift as it stood on the day of the session. */
interface Entry {
  lift: Lift; status: SessionReport['lifts'][number]['status'];
  /** Today's sets, without possible typos. */
  sets: Mark[];
  suspects: Mark[];
  /** The all-time edge just before this session. */
  edge: Corner[];
  /** Days the lift had been trained, today included. */
  days: number;
}

function entriesOf(report: SessionReport, coast: Coast): Entry[] {
  const { workoutId, t } = report;
  const lifts = new Map(coast.lifts.map(lift => [lift.key, lift]));
  return report.lifts.flatMap(({ key, status }) => {
    const lift = lifts.get(key);
    const today = lift?.marks.filter(m => m.workoutId === workoutId) ?? [];
    if (!lift || today.length === 0) return [];
    const edge = lift.events.findLast(e => e.t < t || (e.t === t && e.workoutId < workoutId))?.edge ?? [];
    return [{
      lift, status, edge,
      sets: today.filter(m => !lift.suspects.includes(m)),
      suspects: today.filter(m => lift.suspects.includes(m)),
      days: countUntil(indexOf(lift).days, t),
    }];
  });
}

const cornerOf = (lift: Lift, { kg, reps }: Mark): Corner => ({ kg: lift.weights[columnOf(lift.weights, kg)]!, reps });
const isCorner = (edge: Corner[], c: Corner) => edge.some(e => e.kg === c.kg && e.reps === c.reps);

/** First item with the highest score, comparing scores left to right. */
function best<T>(items: T[], score: (item: T) => number[]): T | undefined {
  let top: { item: T; score: number[] } | undefined;
  for (const item of items) {
    const next = score(item);
    const differs = top ? next.findIndex((n, i) => n !== top!.score[i]) : 0;
    if (!top || (differs >= 0 && next[differs]! > top.score[differs]!)) top = { item, score: next };
  }
  return top?.item;
}

const covers = (a: Corner, b: Corner) => a.kg >= b.kg && a.reps >= b.reps;

/** Today's sets that no earlier set had matched or beaten, the one to name first: normal sets before drop sets, then by difficulty. */
function freshSets({ lift, edge }: Entry, sets: Mark[]): Mark[] {
  return sets
    .filter(set => { const c = cornerOf(lift, set); return !isReached(edge, c.kg, c.reps); })
    .sort((a, b) => Number(a.type === 'dropset') - Number(b.type === 'dropset') || effort(cornerOf(lift, b)) - effort(cornerOf(lift, a)) || b.kg - a.kg);
}

/** What else those sets reached beyond the one named: one set for each corner that neither it nor another set covers. */
function furtherSets(lift: Lift, [named, ...others]: Mark[]): Mark[] {
  const kept: Mark[] = [];
  for (const set of others) {
    const corner = cornerOf(lift, set);
    const passed = others.some(o => { const c = cornerOf(lift, o); return covers(c, corner) && !covers(corner, c); });
    if (!passed && ![named!, ...kept].some(k => covers(cornerOf(lift, k), corner))) kept.push(set);
  }
  return kept;
}

const isHarder = ({ lift, sets }: Entry, set: Mark) => Number(harderSets(lift, sets).includes(set));

/** One set for each lift that took new ground, by the sets `setsOf` gives. A drop set or one of a lift's easier sets leads only when no other lift has better. */
function newGround(entries: Entry[], setsOf: (entry: Entry) => Mark[]): Lead | null {
  const taken = entries.filter(e => e.status === 'new-ground');
  const candidates = taken.map(entry => ({ entry, fresh: freshSets(entry, setsOf(entry)) })).filter(({ fresh }) => fresh.length > 0);
  const pick = best(candidates, ({ entry, fresh: [set] }) => [Number(set!.type !== 'dropset'), isHarder(entry, set!), entry.days]);
  if (!pick) return null;
  const { entry: { lift, edge }, fresh } = pick;
  return {
    kind: 'new-ground', liftKey: lift.key, set: fresh[0]!, alsoNew: furtherSets(lift, fresh),
    previousEdge: edge.map(c => ({ ...c })), otherLifts: candidates.length - 1,
  };
}

/** Before new ground can be called: a set that went past the earlier days if there is one, else the heaviest set of the most trained lift. */
function chartingLead(entries: Entry[]): Lead | null {
  const candidates = entries.map(entry => {
    const sets = entry.sets.length > 0 ? entry.sets : entry.suspects;
    const [improved] = entry.edge.length > 0 ? freshSets(entry, entry.sets) : [];
    return { entry, improved: improved !== undefined, set: improved ?? best(sets, s => [s.kg, s.reps])! };
  });
  const pick = best(candidates, c => [Number(c.improved), c.entry.days]);
  if (!pick) return null;
  const { entry: { lift, edge, days }, set, improved } = pick;
  return { kind: 'charting', liftKey: lift.key, set, improved, previousEdge: edge.map(c => ({ ...c })), daysUntilMapped: Math.max(0, CHARTING_DAYS - days) };
}

/** When this exact weight and reps was new ground, if it still stood at the end of that day and the lift was past charting. */
function wasEdge(lift: Lift, corner: Corner, now: number): number | null {
  const event = lift.events.find(e => e.corner.kg === corner.kg && e.corner.reps === corner.reps);
  if (!event) return null;
  const day = dayOf(event.t);
  const earlierDays = countUntil(indexOf(lift).days, event.t) - 1;
  const dayEnd = lift.events.findLast(e => dayOf(e.t) === day)!;
  return dayOf(now) - day >= NOTABLE_DAYS && earlierDays >= CHARTING_DAYS && isCorner(dayEnd.edge, corner) ? event.t : null;
}

/** One of today's harder sets of a lift. */
interface TopSet { lift: Lift; set: Mark; corner: Corner; edge: Corner[]; days: number; /** When it was last matched or beaten. Null when it never was. */ last: number | null }

/** A lesser set says less than the lift did, so only the harder ones can lead. */
function topSets(entries: Entry[], now: number): TopSet[] {
  return entries.flatMap(({ lift, sets, edge, days }) => {
    return harderSets(lift, sets).map(set => {
      const corner = cornerOf(lift, set);
      const last = lift.marks.findLast((m, i) => m.t < now && lift.weights[indexOf(lift).columns[i]!]! >= corner.kg && m.reps >= corner.reps);
      return { lift, set, corner, edge, days, last: last?.t ?? null };
    });
  });
}

const sameSpot = (lift: Lift, a: Mark, b: Mark) => a.reps === b.reps && cornerOf(lift, a).kg === cornerOf(lift, b).kg;

/** How often this exact weight and reps was done in the session of `set`. */
const timesToday = (lift: Lift, set: Mark) => lift.marks.filter(m => m.workoutId === set.workoutId && sameSpot(lift, m, set)).length;

/**
 * Compares effort only between the same weight and reps, and only when every such set today was rated below every
 * one rated on the first day. Gives the highest rating today and the lowest then, so no set is left out of the claim.
 */
function easier(lift: Lift, first: Mark | undefined, set: Mark): Easier | null {
  if (!first || first.rpe === null || !sameSpot(lift, first, set)) return null;
  const alike = lift.marks.filter(m => sameSpot(lift, m, set));
  const today = alike.filter(m => m.workoutId === set.workoutId).map(m => m.rpe);
  const rated = today.filter(rpe => rpe !== null);
  if (rated.length < today.length) return null;
  const then = Math.min(...alike.filter(m => dayOf(m.t) === dayOf(first.t)).map(m => m.rpe ?? Infinity));
  const now = Math.max(...rated);
  return now < then ? { then, now, date: first.t } : null;
}

/**
 * A former edge that was repeated today and has since been passed, after it had been out of reach of the tide.
 * One matched within the lift's own tide window is a routine set, and calling it once new ground would oversell it.
 */
function onceBest(tops: TopSet[], now: number): Lead | null {
  const candidates = tops.flatMap(top => {
    const { lift, corner, edge, last } = top;
    if (last === null || dayOf(now) - dayOf(last) < tideWindow(lift, now) || isCorner(edge, corner)) return [];
    const date = wasEdge(lift, corner, now);
    return date === null ? [] : [{ ...top, last, date }];
  });
  const pick = best(candidates, c => [-dayOf(c.last), -c.date, c.days]);
  if (!pick) return null;
  const { lift, set, corner, date, last } = pick;
  const then = lift.marks.find(m => m.t === date && m.reps === corner.reps && cornerOf(lift, m).kg === corner.kg);
  return { kind: 'once-best', liftKey: lift.key, set, date, timesToday: timesToday(lift, set), lastMatched: last, easier: easier(lift, then, set) };
}

/**
 * A set on ground already reached, and the date that combination was first matched or beaten.
 * Sets on the high-water mark come first, the one longest out of use before the rest. Failing those it is the
 * heaviest of the harder sets of the most trained lift, with `onMark` false.
 */
function matched(tops: TopSet[], now: number): Lead | null {
  const candidates = tops
    .filter(({ edge, corner }) => isReached(edge, corner.kg, corner.reps))
    .map(top => ({ ...top, onMark: isCorner(top.edge, top.corner) }));
  const pick = best(candidates, c => [Number(c.onMark), c.onMark ? -dayOf(c.last ?? now) : 0, c.days, c.set.kg, c.set.reps]);
  const first = pick && firstReached(pick.lift, pick.corner.kg, pick.corner.reps, now);
  if (!first) return null;
  const { lift, set, onMark } = pick;
  return {
    kind: 'matched', liftKey: lift.key, set, firstDate: first.mark.t, onMark,
    timesToday: timesToday(lift, set), easier: easier(lift, first.mark, set),
  };
}

/** Only sessions that moved an edge are looked at, newest first. */
function latestNewGround(workouts: Workout[], coast: Coast): string | null {
  const moved = new Set(coast.lifts.flatMap(lift => lift.events.map(e => e.workoutId)));
  for (const id of sessionIds(workouts)) {
    if (!moved.has(id)) continue;
    const report = sessionReport(coast, workouts, id);
    if (report && newGround(entriesOf(report, coast), e => e.sets)) return id;
  }
  return null;
}

/**
 * Order: new ground, once best after a long gap, matched, charting, nothing mapped. A possible typo leads only when nothing else can.
 * For 'charting', `daysUntilMapped` is how many more training days the lift needs after today: 2, 1, or 0 when the
 * next session can be read.
 */
function lead(report: SessionReport, coast: Coast): Lead {
  const entries = entriesOf(report, coast);
  const read = entries.filter(e => e.status !== 'still-charting');
  const charting = entries.filter(e => e.status === 'still-charting');
  const tops = topSets(read, report.t);
  const found = newGround(read, e => e.sets)
    ?? onceBest(tops, report.t)
    ?? matched(tops, report.t)
    ?? newGround(read, e => e.suspects)
    ?? chartingLead(charting)
    // Nothing but a slip far too light, which stands on the map well inside the line.
    ?? matched(topSets(read.map(e => ({ ...e, sets: e.suspects })), report.t), report.t);
  return found ?? { kind: 'nothing-mapped' };
}

export const insights: Insights = { tideWindow, lastDone, liftState, breaks, coverage, tideLine, lead, atWeight, latestNewGround, sessionIds };
export { tideWindow, lastDone, liftState, breaks, coverage, tideLine, lead, atWeight, latestNewGround, sessionIds };
