// When each lift last took new ground, and All lifts read in that order. Dates only: they never say why.
import type { Corner, Lift } from '../types';
import { engine } from './adapters/engine';
import { count, date, dayOf } from './format';
import { captionWords } from './words';

/** New ground is only called once a lift was trained on this many earlier days. */
const CHARTING_DAYS = 3;
/** The last day counts as one of them. */
const RECENT_DAYS = 28;
/** With fewer dated lifts than this there is nothing to compare. */
const LEAST_DATED = 4;

const calledTimes = new WeakMap<Lift, number[]>();

/** Start of every session where this lift took new ground, oldest first: the rule of the session page. A possible typo takes none. */
function timesOf(lift: Lift): number[] {
  const known = calledTimes.get(lift);
  if (known) return known;
  const { marks, events, suspects } = lift;
  const times: number[] = [];
  /** The mark as it stood before the session being read. */
  let edge: Corner[] = [];
  let event = 0;
  let days = 0;
  for (let i = 0; i < marks.length;) {
    const { workoutId, t } = marks[i]!;
    if (i === 0 || dayOf(marks[i - 1]!.t) !== dayOf(t)) days++;
    let took = false;
    for (; marks[i]?.workoutId === workoutId; i++) {
      const mark = marks[i]!;
      took ||= !suspects.includes(mark) && !engine.isReached(edge, mark.kg, mark.reps);
    }
    if (took && days > CHARTING_DAYS) times.push(t);
    for (; events[event]?.workoutId === workoutId; event++) edge = events[event]!.edge;
  }
  calledTimes.set(lift, times);
  return times;
}

/** When this lift last took new ground, at or before `t`. Null when none was called by then. */
export const lastCalled = (lift: Lift, t: number): number | null => timesOf(lift).findLast(at => at <= t) ?? null;

// ---------- The sentence above the cards ----------

export interface CalledStory {
  lifts: number;
  /** How many of them took new ground in the 28 days to `now`. */
  recent: number;
  /** The lift whose latest new ground is the oldest, the most trained one on a tie. Lifts without any are left out. */
  longest: { lift: Lift; t: number };
  now: number;
}

/** `lifts` are the ones in use, most trained first, and `now` is the end of the timeline. Null when too few have a date: then the control stays away too. */
export function calledStory(lifts: Lift[], now: number): CalledStory | null {
  const dated = lifts.flatMap(lift => { const t = lastCalled(lift, now); return t === null ? [] : [{ lift, t }]; });
  if (dated.length < LEAST_DATED) return null;
  return {
    lifts: lifts.length, now,
    recent: dated.filter(({ t }) => dayOf(now) - dayOf(t) < RECENT_DAYS).length,
    longest: dated.reduce((oldest, next) => (next.t < oldest.t ? next : oldest)),
  };
}

/** The lift is handed over apart from the text, because its name needs isolating on the page. `longest` is null when even that lift moved in those days. */
export interface CalledWords { count: string; longest: { before: string; lift: Lift; after: string } | null }

export function calledWords({ lifts, recent, longest, now }: CalledStory): CalledWords {
  const days = `the ${RECENT_DAYS} days to ${date(now)}`;
  if (recent === lifts) return { count: `All ${count(lifts)} lifts took new ground in ${days}.`, longest: null };
  // The lifts left over never took new ground, so the oldest date would point at the wrong one.
  const isRecent = dayOf(now) - dayOf(longest.t) < RECENT_DAYS;
  return {
    count: recent === 0 ? `None of these ${count(lifts)} lifts took new ground in ${days}.` : `In ${days}, ${count(recent)} of these ${count(lifts)} lifts took new ground.`,
    longest: isRecent ? null : { before: 'The longest since: ', lift: longest.lift, after: `, ${date(longest.t)}.` },
  };
}

// ---------- The order of the cards ----------

export type LiftOrder = 'trained' | 'ground';
export const LIFT_ORDERS: { id: LiftOrder; label: string; said: string }[] = [
  { id: 'trained', label: 'Most trained', said: 'Ordered by most trained.' },
  { id: 'ground', label: 'Latest new ground', said: 'Ordered by latest new ground.' },
];

/** A new list. `lifts` come most trained first, and that order decides ties and the lifts without new ground, which go last. */
export function inOrder(lifts: Lift[], order: LiftOrder, now: number): Lift[] {
  if (order === 'trained') return [...lifts];
  const at = (lift: Lift) => lastCalled(lift, now) ?? Number.MIN_SAFE_INTEGER;
  return [...lifts].sort((a, b) => at(b) - at(a));
}

/** The date line of a card in use, in either order. A lift that was not logged by `t` says so in both. */
export function cardDate(lift: Lift, order: LiftOrder, t: number): string {
  if (order === 'trained' || lift.firstT > t) return captionWords(lift, t);
  const called = lastCalled(lift, t);
  return called === null ? 'No new ground called yet' : `New ground ${date(called)}`;
}
