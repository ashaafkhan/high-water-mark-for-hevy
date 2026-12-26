import type {
  Coast, Corner, EdgeEvent, Engine, FirstReached, Lift, LiftSet, Mark, NotMapped, NotMappedReason, SessionLift, SessionReport, Workout, WorkoutExercise,
} from '../types';
import { tooLight } from './light';

/** Weights closer than this are the same weight: 135 lb arrives as 61.23 or 61.235. */
const KG_TOLERANCE = 0.05;
const DAY_MS = 86_400_000;
const TIDE_DAYS = 42;
const CHARTING_DAYS = 3;
const RECENT_DAYS = 3;
const NEAR_REPS = 3;
const SUSPECT_JUMP = 1.6;
const SUSPECT_RETURN = 0.85;

interface Group { key: string; title: string; sets: LiftSet[]; marks: Mark[]; bare: number[] }

const atLeast = (kg: number, target: number) => kg + KG_TOLERANCE >= target;
const reaches = (a: Corner, kg: number, reps: number) => a.reps >= reps && atLeast(a.kg, kg);

/** Calendar day in the viewer's time zone, as a day number. */
function dayOf(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

const countDays = (marks: Mark[]) => new Set(marks.map(m => dayOf(m.t))).size;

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

/** Lightest member of each cluster of equal-within-tolerance weights, ascending. */
function distinctWeights(marks: Mark[]): number[] {
  const weights: number[] = [];
  for (const kg of [...new Set(marks.map(m => m.kg))].sort((a, b) => a - b)) {
    const last = weights.at(-1);
    if (last === undefined || !atLeast(last, kg)) weights.push(kg);
  }
  return weights;
}

/** Edges use the cluster weight, so near-equal weights never make two corners. */
function cornerOf(mark: Mark, weights: number[]): Corner {
  return { kg: weights.findLast(w => w <= mark.kg) ?? mark.kg, reps: mark.reps };
}

/** Returns the same array when the corner is already reached. */
function extend(edge: Corner[], corner: Corner): Corner[] {
  if (isReached(edge, corner.kg, corner.reps)) return edge;
  return [...edge.filter(c => !reaches(corner, c.kg, c.reps)), corner].sort((a, b) => a.kg - b.kg);
}

const edgeOf = (marks: Mark[], weights: number[]) =>
  marks.reduce<Corner[]>((edge, m) => extend(edge, cornerOf(m, weights)), []);

function edgeEvents(marks: Mark[], weights: number[]): EdgeEvent[] {
  const events: EdgeEvent[] = [];
  let edge: Corner[] = [];
  for (const mark of marks) {
    const corner = cornerOf(mark, weights);
    const next = extend(edge, corner);
    if (next === edge) continue;
    edge = next;
    events.push({ t: mark.t, workoutId: mark.workoutId, corner, edge });
  }
  return events;
}

/** A jump far past every earlier set that no later set comes near, or the one set far lighter than all the others. */
function findSuspects(marks: Mark[]): Mark[] {
  const heaviestAfter: number[] = [];
  let heaviest = 0;
  for (let i = marks.length - 1; i >= 0; i--) {
    heaviestAfter[i] = heaviest;
    heaviest = Math.max(heaviest, marks[i]!.kg);
  }
  const light = tooLight(marks);
  let best = Infinity;
  return marks.filter((m, i) => {
    const jumped = m.kg > best * SUSPECT_JUMP + KG_TOLERANCE;
    // A slip far too light is no measure of what came before a heavy set.
    if (m !== light) best = best === Infinity ? m.kg : Math.max(best, m.kg);
    return m === light || (jumped && !atLeast(heaviestAfter[i]!, m.kg * SUSPECT_RETURN));
  });
}

/** Valid workouts in time order, keeping the last copy of a repeated id. */
function timeline(workouts: Workout[]): { workout: Workout; t: number }[] {
  return [...new Map(workouts.map(w => [w.id, w])).values()]
    .map(workout => ({ workout, t: Date.parse(workout.start) }))
    .filter(({ t }) => Number.isFinite(t))
    .sort((a, b) => a.t - b.t || (a.workout.id < b.workout.id ? -1 : 1));
}

/** What makes two exercises the same lift. */
const keyOf = (e: WorkoutExercise) => e.templateId ?? `title:${e.title.trim().toLowerCase()}`;

function groupByLift(entries: { workout: Workout; t: number }[], hidden?: ReadonlySet<string>): Group[] {
  const groups = new Map<string, Group>();
  for (const { workout, t } of entries) {
    let setIndex = 0;
    for (const exercise of workout.exercises) {
      const key = keyOf(exercise);
      const group = groups.get(key) ?? { key, title: exercise.title, sets: [], marks: [], bare: [] };
      groups.set(key, group);
      group.title = exercise.title;
      for (const set of exercise.sets) {
        const index = setIndex++;
        if (set.type === 'warmup') continue;
        group.sets.push(set);
        const { kg, reps, type, rpe } = set;
        if ((reps ?? 0) >= 1 && !((kg ?? 0) > 0) && group.bare.at(-1) !== t) group.bare.push(t);
        if (kg === null || reps === null || !(kg > 0 && reps >= 1)) continue;
        const mark: Mark = { kg, reps, t, workoutId: workout.id, setIndex: index, type, rpe };
        if (!hidden?.has(markId(mark))) group.marks.push(mark);
      }
    }
  }
  return [...groups.values()];
}

function notMappedReason({ title, sets, marks }: Group): NotMappedReason | null {
  if (/\bassisted\b/i.test(title)) return 'assisted';
  if (marks.length > 0) return null;
  if (sets.some(s => (s.km ?? 0) > 0 || (s.sec ?? 0) > 0)) return 'timed-or-distance';
  if (sets.some(s => (s.reps ?? 0) >= 1 && !((s.kg ?? 0) > 0))) return 'bodyweight';
  return 'too-few-sets';
}

function buildLift({ key, title, marks, bare }: Group): Lift {
  const weights = distinctWeights(marks);
  const events = edgeEvents(marks, weights);
  return {
    key, title, marks, weights, events,
    days: countDays(marks),
    firstT: marks[0]!.t,
    lastT: marks.at(-1)!.t,
    edge: events.at(-1)!.edge,
    suspects: findSuspects(marks),
    bare,
  };
}

function buildCoast(workouts: Workout[], hidden?: ReadonlySet<string>): Coast {
  const entries = timeline(workouts);
  const lifts: Lift[] = [];
  const notMapped: NotMapped[] = [];
  for (const group of groupByLift(entries, hidden)) {
    const reason = notMappedReason(group);
    if (reason) notMapped.push({ title: group.title, reason, sets: group.sets.length });
    else lifts.push(buildLift(group));
  }
  lifts.sort((a, b) => b.days - a.days || b.marks.length - a.marks.length || a.title.localeCompare(b.title));
  notMapped.sort((a, b) => b.sets - a.sets || a.title.localeCompare(b.title));
  return { lifts, notMapped, workouts: entries.length, firstT: entries[0]?.t ?? 0, lastT: entries.at(-1)?.t ?? 0, starts: entries.map(e => e.t) };
}

function edgeAt(lift: Lift, t: number): Corner[] {
  return lift.events[countUntil(lift.events, t) - 1]?.edge ?? [];
}

function tideAt(lift: Lift, t: number, windowDays = TIDE_DAYS): Corner[] {
  const recent = lift.marks.slice(countUntil(lift.marks, t - windowDays * DAY_MS), countUntil(lift.marks, t));
  return edgeOf(recent, lift.weights);
}

function isReached(edge: Corner[], kg: number, reps: number): boolean {
  return edge.some(c => reaches(c, kg, reps));
}

const firstMark = (lift: Lift, kg: number, reps: number) =>
  lift.marks.find(m => m.reps >= reps && reaches(cornerOf(m, lift.weights), kg, reps));

function firstReached(lift: Lift, kg: number, reps: number, now: number): FirstReached | null {
  const mark = firstMark(lift, kg, reps);
  return mark && mark.t <= now ? { mark, daysAgo: dayOf(now) - dayOf(mark.t) } : null;
}

/**
 * One rep more than the most so far, at each weight used, where a set of the lift's last three training days was
 * within one weight step and three reps of it. Nearest first. Empty when the latest sets were well inside the mark.
 * Only sets after `since` count as recent, the same rule as for the tide.
 */
function dryGround(lift: Lift, limit = 6, since = -Infinity): Corner[] {
  const { edge, marks, weights } = lift;
  const recentDays = [...new Set(marks.map(m => dayOf(m.t)))].slice(-RECENT_DAYS);
  const recent = marks.filter(m => m.t > since && dayOf(m.t) >= recentDays[0]!)
    .map(m => ({ ...cornerOf(m, weights), column: weights.findLastIndex(w => w <= m.kg) }));
  return weights
    .map((kg, column) => {
      const reps = Math.floor(edge.find(c => atLeast(c.kg, kg))!.reps) + 1;
      const near = recent.filter(m => Math.abs(m.column - column) <= 1 && Math.abs(m.reps - reps) <= NEAR_REPS);
      const distance = near.reduce((min, m) => Math.min(min, Math.abs(m.kg - kg) / kg + Math.abs(m.reps - reps) / reps), Infinity);
      return { step: { kg, reps }, distance };
    })
    .filter(({ distance }) => distance < Infinity)
    .sort((a, b) => a.distance - b.distance || b.step.kg - a.step.kg)
    .slice(0, limit)
    .map(({ step }) => step);
}

/** Orders sets by difficulty only. Never shown. */
const effort = ({ kg, reps }: Corner) => kg * (1 + reps / 30);

/** The harder half of one lift's sets in a session, hardest first, without any that another of them passed. */
function harderSets(lift: Lift, sets: Mark[]): Mark[] {
  const all = sets.map(set => ({ set, corner: cornerOf(set, lift.weights) })).sort((a, b) => effort(b.corner) - effort(a.corner));
  const middle = all.length ? effort(all[(all.length - 1) >> 1]!.corner) : 0;
  return all
    .filter(({ corner: c }) => effort(c) >= middle && !all.some(({ corner: o }) => reaches(o, c.kg, c.reps) && !sameCorner(o, c)))
    .map(({ set }) => set);
}

const sameCorner = (a: Corner, b: Corner) => reaches(a, b.kg, b.reps) && reaches(b, a.kg, a.reps);
const isInside = (edge: Corner[], c: Corner) => isReached(edge, c.kg, c.reps) && !edge.some(e => sameCorner(e, c));

/** An old mark is only named for one of the day's harder sets, the hardest first. */
function findOnceBest(lift: Lift, today: Mark[], edgeBefore: Corner[]): SessionLift['onceBest'] {
  const day = dayOf(today[0]!.t);
  const earlier = lift.events.filter(e => dayOf(e.t) < day);
  const dayEnds = earlier.filter((e, i) => i === earlier.length - 1 || dayOf(earlier[i + 1]!.t) !== dayOf(e.t));

  for (const set of harderSets(lift, today.filter(m => !lift.suspects.includes(m)))) {
    const corner = cornerOf(set, lift.weights);
    if (!isInside(edgeBefore, corner)) continue;
    const covered = (edge: Corner[]) => edge.filter(c => reaches(corner, c.kg, c.reps));
    const lastTime = dayEnds.findLast(e => !isInside(e.edge, corner) && covered(e.edge).length > 0);
    const [matched] = covered(lastTime?.edge ?? [])
      .sort((a, b) => effort(b) - effort(a));
    const edgeSet = matched && firstMark(lift, matched.kg, matched.reps);
    if (edgeSet) return { set, date: edgeSet.t, edgeSet };
  }
  return null;
}

function reportLift(lift: Lift, workoutId: string): (SessionLift & { order: number }) | null {
  const start = lift.marks.findIndex(m => m.workoutId === workoutId);
  if (start < 0) return null;
  const before = lift.marks.slice(0, start);
  const today = lift.marks.filter(m => m.workoutId === workoutId);
  const { key, title, weights } = lift;
  const order = today[0]!.setIndex;

  const day = dayOf(today[0]!.t);
  if (countDays(before.filter(m => dayOf(m.t) < day)) < CHARTING_DAYS) {
    return { key, title, status: 'still-charting', newCorners: [], onceBest: null, order };
  }

  const edgeBefore = edgeOf(before, weights);
  const edgeToday = edgeOf(today, weights);
  const newCorners = edgeToday.filter(c => !isReached(edgeBefore, c.kg, c.reps));
  const matched = edgeToday.some(c => edgeBefore.some(e => sameCorner(e, c)));
  const status = newCorners.length > 0 ? 'new-ground' : matched ? 'at-the-mark' : 'below';
  return { key, title, status, newCorners, onceBest: findOnceBest(lift, today, edgeBefore), order };
}

function sessionReport(coast: Coast, workouts: Workout[], workoutId: string): SessionReport | null {
  const workout = workouts.findLast(w => w.id === workoutId);
  const t = Date.parse(workout?.start ?? '');
  if (!workout || !Number.isFinite(t)) return null;
  const lifts = coast.lifts
    .map(lift => reportLift(lift, workoutId))
    .filter(report => report !== null)
    .sort((a, b) => a.order - b.order)
    .map(({ order: _, ...report }) => report);
  return { workoutId, title: workout.title, t, lifts };
}

/** setIndex counts every set in the workout, so ids stay unique when an exercise appears twice. */
function markId(m: Mark): string {
  return `${m.workoutId}:${m.setIndex}:${m.kg}x${m.reps}`;
}

export const engine: Engine = { buildCoast, edgeAt, tideAt, isReached, firstReached, dryGround, sessionReport, markId };
export { buildCoast, edgeAt, tideAt, isReached, firstReached, dryGround, sessionReport, markId, effort, harderSets, keyOf };
