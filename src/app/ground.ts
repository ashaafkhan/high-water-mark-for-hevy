// What a chart of the heaviest weight alone would leave out, counted over the whole history.
import type { Corner, Lift, Mark } from '../types';
import { engine } from './adapters/engine';
import type { Book } from './book';
import { count, dayOf, plural } from './format';

/** New ground is only claimed once a lift was trained on this many earlier days. */
const CHARTING_DAYS = 3;
const KG_TOLERANCE = 0.05;
/** With fewer sessions of new ground than this there is nothing to tell yet. */
const LEAST_SESSIONS = 5;

export interface GroundStory {
  sessions: number;
  /** Sessions that took new ground, by the rule of the session page. */
  took: number;
  /** Of those, the ones where no lift that took new ground had a new heaviest weight. */
  unseen: number;
  /** The latest session of the second kind. */
  latest: string | null;
}

/** The sets of a lift, one group for each session, oldest first. */
function bySession({ marks }: Lift): Mark[][] {
  const groups = new Map<string, Mark[]>();
  for (const mark of marks) {
    const group = groups.get(mark.workoutId);
    if (group) group.push(mark);
    else groups.set(mark.workoutId, [mark]);
  }
  return [...groups.values()];
}

/** The sessions where this lift took new ground, and whether it had a new heaviest weight then. A possible typo takes none. */
function groundOf(lift: Lift, typos: Mark[]): { id: string; heavier: boolean }[] {
  const edges = new Map(lift.events.map(e => [e.workoutId, e.edge]));
  const days = new Set<number>();
  let edge: Corner[] = [];
  let heaviest = 0;
  return bySession(lift).flatMap(sets => {
    const { workoutId: id, t } = sets[0]!;
    const read = sets.filter(m => !typos.includes(m));
    const earlierDays = days.size - Number(days.has(dayOf(t)));
    const took = earlierDays >= CHARTING_DAYS && read.some(m => !engine.isReached(edge, m.kg, m.reps));
    const heavier = read.some(m => m.kg > heaviest + KG_TOLERANCE);
    days.add(dayOf(t));
    edge = edges.get(id) ?? edge;
    heaviest = Math.max(heaviest, ...read.map(m => m.kg));
    return took ? [{ id, heavier }] : [];
  });
}

export function groundStory(book: Book): GroundStory {
  const { coast, sessions } = book;
  /** For each session that took new ground, whether any lift that took it had a new heaviest weight. */
  const taken = new Map<string, boolean>();
  for (const lift of coast.lifts) {
    for (const { id, heavier } of groundOf(lift, book.suspects(lift))) taken.set(id, heavier || taken.get(id) === true);
  }
  const unseen = sessions.filter(id => taken.get(id) === false);
  return { sessions: sessions.length, took: taken.size, unseen: unseen.length, latest: unseen[0] ?? null };
}

/** Null when there is too little to tell. */
export function groundWords({ sessions, took, unseen }: GroundStory): string | null {
  if (took < LEAST_SESSIONS || unseen === 0) return null;
  return `${count(took)} of ${plural(sessions, 'session')} took new ground. In ${unseen === took ? 'all' : count(unseen)} of them, no lift that took it had a new heaviest weight.`;
}
