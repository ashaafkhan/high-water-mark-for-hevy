// Last time's sets of one lift, and the spot its weight and rep buttons start from. Pure, so each claim can be tested.
import { effort } from './adapters/engine';
import { date, weight } from './format';
import { cornerOf, setsText } from './words';
import type { Corner, Lift, Mark, Units } from '../types';

export interface LastTime {
  /** For the link: `book.sessionHref(workoutId)`. */
  workoutId: string;
  t: number;
  /** Every mapped set of that session, in the order done. Hidden sets are not on the lift, so they are not here. */
  marks: Mark[];
}

/** The lift's latest session with a set on its map, by `t`. Null before the first. */
export function lastTime(lift: Lift, t: number): LastTime | null {
  const last = lift.marks.findLast(m => m.t <= t);
  return last ? { workoutId: last.workoutId, t: last.t, marks: lift.marks.filter(m => m.workoutId === last.workoutId) } : null;
}

export interface LastTimeWords { /** The part that links to the session. */ link: string; sets: string; /** Both, as one line. */ text: string }

/** "Last time, 15 Dec 2026: 50 kg × 15, 15". A lift also done without a weight may have been done since, so its line says "Last with weight", which also fits one line on a phone. */
export function lastTimeWords(lift: Lift, { t, marks }: LastTime, units: Units): LastTimeWords {
  const link = `Last ${lift.bare.length > 0 ? 'with weight' : 'time'}, ${date(t)}`;
  const sets = setsText(marks, units);
  return { link, sets, text: `${link}: ${sets}` };
}

/**
 * Where the buttons start: the hardest set of last time, the heavier one on a tie, leaving out possible typos.
 * When every set that day may be a typo, the first of them. Before the first set, the lightest weight for one rep.
 */
export function startingSpot(lift: Lift, last: LastTime | null, typos: readonly Mark[] = lift.suspects): Corner {
  if (!last) return { kg: lift.weights[0]!, reps: 1 };
  const spotOf = (m: Mark): Corner => ({ kg: cornerOf(lift, m).kg, reps: Math.floor(m.reps) });
  const sure = last.marks.filter(m => !typos.includes(m)).map(spotOf);
  const [hardest] = sure.sort((a, b) => effort(b) - effort(a) || b.kg - a.kg);
  return hardest ?? spotOf(last.marks[0]!);
}

export type Way = 'lighter' | 'heavier' | 'fewer' | 'more';

/** The spot one tap away from `from`, or null where the map ends. `mostReps` is the highest rep count on the map. */
export function stepFrom(lift: Lift, mostReps: number, from: Corner, way: Way): Corner | null {
  const column = Math.max(0, lift.weights.findLastIndex(w => w <= from.kg + 0.05)) + (way === 'heavier' ? 1 : way === 'lighter' ? -1 : 0);
  const reps = from.reps + (way === 'more' ? 1 : way === 'fewer' ? -1 : 0);
  const kg = lift.weights[column];
  return kg !== undefined && reps >= 1 && reps <= mostReps ? { kg, reps } : null;
}

/** What the two values between the buttons read, for the starting spot as for a picked one. */
export const stepValues = ({ kg, reps }: Corner, units: Units) => ({ weight: weight(kg, units), reps: `${reps}\u00a0${reps === 1 ? 'rep' : 'reps'}` });

/** The spoken label of the group of buttons. Pass null once a spot is picked. */
export function stepperLabel(start: Corner | null, units: Units): string {
  const from = start && stepValues(start, units);
  return `Look up a weight and rep count${from ? `, starting from ${from.weight} for ${from.reps}` : ''}`;
}
