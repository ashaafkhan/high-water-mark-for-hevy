import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, lifterNames, lifters } from '../../tests/fixtures/lifters';
import type { Lift, Workout } from '../types';
import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { Book } from './book';
import { calledStory, calledWords, cardDate, inOrder, lastCalled, LIFT_ORDERS, type CalledStory } from './called';
import { date, dayOf, endOfDay } from './format';
import { quietSessions } from './records';

const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const day = (t: number | null) => (t === null ? null : plain(date(t)));

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});
const sampleBook = () => new Book(sample, { sample: true, username: null, clock: 0 });
const bookOf = (workouts: Workout[]) => new Book(workouts, { sample: false, username: 'ann', clock: FIXTURE_NOW, syncedAt: FIXTURE_NOW });
/** The group "In use" of All lifts. */
const inUse = ({ coast, now }: Book) => coast.lifts.filter(l => ['active', 'resting'].includes(insights.liftState(l, coast, now)));
const liftOf = (book: Book, title: string) => book.coast.lifts.find(l => l.title.startsWith(title))!;
const said = (story: CalledStory | null) => {
  if (!story) return null;
  const { count, longest } = calledWords(story);
  return plain(longest ? `${count} ${longest.before}${longest.lift.title}${longest.after}` : count);
};

/** One session of made-up lifts at noon on a day of 2026: [name, kg, reps]. */
type Did = [title: string, kg: number, reps: number];
const at = (month: number, dayOfMonth: number, hour = 12) => new Date(2026, month - 1, dayOfMonth, hour).getTime();
const session = (t: number, ...did: Did[]): Workout => ({
  id: `s${t}`, title: 'Gym', start: new Date(t).toISOString(), end: new Date(t + 3_600_000).toISOString(),
  exercises: did.map(([title, kg, reps]) => ({ title, templateId: null, sets: [{ index: 0, type: 'normal', kg, reps, km: null, sec: null, rpe: null }] })),
});
const coastOf = (...workouts: Workout[]) => engine.buildCoast(workouts).lifts;
/** Three days to chart a lift, then new ground on `month`/`d`. */
const lifter = (title: string, month: number, d: number): Workout[] =>
  [[1, 1], [1, 3], [1, 5]].map(([m, x]) => session(at(m!, x!) + title.charCodeAt(0), [title, 50, 8])).concat(session(at(month, d) + title.charCodeAt(0), [title, 50, 9]));
const NOW = endOfDay(at(12, 24));

/** The same rule from the logged sets alone, without edges, events or marks: for each lift, every session that took new ground. */
function recount(workouts: Workout[], doubtful: Set<string>): Map<string, number[]> {
  const found = new Map<string, number[]>();
  const before = new Map<string, { kg: number; reps: number; day: string }[]>();
  for (const { id, start, exercises } of [...workouts].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || (a.id < b.id ? -1 : 1))) {
    const today = new Date(start).toDateString();
    for (const title of new Set(exercises.map(e => e.title))) {
      const old = before.get(title) ?? [];
      const sets = exercises.filter(e => e.title === title).flatMap(e => e.sets)
        .filter(s => s.type !== 'warmup' && (s.kg ?? 0) > 0 && (s.reps ?? 0) >= 1).map(s => ({ kg: s.kg!, reps: s.reps!, day: today }));
      const fresh = sets.some(s => !doubtful.has(`${id}/${title}/${s.kg}/${s.reps}`) && !old.some(o => o.kg + 0.05 >= s.kg && o.reps >= s.reps));
      if (fresh && new Set(old.map(o => o.day).filter(d => d !== today)).size >= 3) found.set(title, [...(found.get(title) ?? []), Date.parse(start)]);
      before.set(title, [...old, ...sets]);
    }
  }
  return found;
}
const doubtfulIn = (book: Book) => new Set(book.coast.lifts.flatMap(l => l.suspects.map(m => `${m.workoutId}/${l.title}/${m.kg}/${m.reps}`)));

describe('when a lift last took new ground', () => {
  it('gives the dates of the sample', () => {
    const book = sampleBook();
    expect(day(lastCalled(liftOf(book, 'Lat Pulldown'), book.now))).toBe('11 Aug 2026');
    expect(day(lastCalled(liftOf(book, 'Rear Delt Reverse Fly'), book.now))).toBe('6 Feb 2026');
    for (const title of ['Overhead Triceps Extension', 'Single Arm Triceps Pushdown']) {
      expect(inUse(book), title).toContain(liftOf(book, title));
      expect(lastCalled(liftOf(book, title), book.now), title).toBeNull();
    }
  });

  it('does not call an edge move on the third training day, and calls one on the fourth', () => {
    const days = [1, 3, 5, 7].map((d, i) => session(at(12, d), ['Row', 50, 8 + i]));
    const [third] = coastOf(...days.slice(0, 3));
    expect(third!.events).toHaveLength(3);
    expect(lastCalled(third!, NOW)).toBeNull();
    const [fourth] = coastOf(...days);
    expect(lastCalled(fourth!, NOW)).toBe(at(12, 7));
    expect(lastCalled(fourth!, at(12, 7) - 1)).toBeNull();
    expect(lastCalled(fourth!, at(12, 7))).toBe(at(12, 7));
  });

  it('counts days, not sessions, and never the day itself', () => {
    const [lift] = coastOf(...[1, 3].map(d => session(at(12, d), ['Row', 50, 8])), session(at(12, 5, 9), ['Row', 50, 9]), session(at(12, 5, 18), ['Row', 50, 10]));
    expect(lastCalled(lift!, NOW)).toBeNull();
  });

  it('is not moved by a set that only equals the mark, also when the weight was rounded differently', () => {
    const [lift] = coastOf(...[1, 3, 5].map(d => session(at(12, d), ['Row', 61.23, 8])), session(at(12, 7), ['Row', 61.235, 8]), session(at(12, 9), ['Row', 50, 8]));
    expect(lastCalled(lift!, NOW)).toBeNull();
  });

  it.each(['sample', ...lifterNames] as const)('agrees for %s with a loop over its sets, at every session', name => {
    const book = name === 'sample' ? sampleBook() : bookOf(lifters[name]());
    const called = recount(book.workouts, doubtfulIn(book));
    for (const lift of book.coast.lifts) {
      const times = called.get(lift.title) ?? [];
      for (const t of [book.coast.firstT - 1, ...new Set(lift.marks.map(m => m.t)), book.now]) {
        expect(lastCalled(lift, t), `${lift.title} at ${date(t)}`).toBe(times.findLast(x => x <= t) ?? null);
      }
    }
  });

  it('calls the same sessions as the session page and as the count of the whole history', () => {
    const book = sampleBook();
    const taken = new Set<string>();
    for (const id of book.sessions) {
      const report = engine.sessionReport(book.coast, book.workouts, id)!;
      for (const { key, status } of report.lifts) {
        expect(lastCalled(book.lift(key)!, report.t) === report.t, `${id} ${key}`).toBe(status === 'new-ground');
        if (status === 'new-ground') taken.add(id);
      }
    }
    expect(taken.size).toBe(quietSessions(book).total);
  });

  it('leaves out a possible typo until it is judged right, and a hidden set always', () => {
    const usual = [1, 3, 5, 7, 9].map(d => session(at(12, d), ['Leg Press', 100, d === 7 ? 11 : 10]));
    const book = bookOf([...usual, session(at(12, 20), ['Leg Press', 200, 10])]);
    const lift = () => book.coast.lifts[0]!;
    expect(lift().suspects).toHaveLength(1);
    expect(day(lastCalled(lift(), book.now))).toBe('7 Dec 2026');
    book.keep(lift().suspects[0]!);
    expect(day(lastCalled(lift(), book.now))).toBe('20 Dec 2026');
    book.hide(lift().marks.at(-1)!, true);
    expect(day(lastCalled(lift(), book.now))).toBe('7 Dec 2026');
  });
});

describe('the sentence above the cards', () => {
  it('counts 7 of 19 in the sample and names the longest since', () => {
    const book = sampleBook();
    const lifts = inUse(book);
    const recent = lifts.filter(l => { const t = lastCalled(l, book.now); return t !== null && dayOf(book.now) - dayOf(t) < 28; });
    const seven = ['Preacher Curl', 'Triceps Extension', 'Triceps Rope Pushdown', 'Seated Calf Raise', 'Chest Press', 'Seated Shoulder Press', 'Back Extension'];
    expect(recent).toHaveLength(7);
    for (const title of seven) expect(recent.filter(l => l.title.startsWith(title)), title).toHaveLength(1);
    expect(said(calledStory(lifts, book.now)))
      .toBe('In the 28 days to 24 Dec 2026, 7 of these 19 lifts took new ground. The longest since: Rear Delt Reverse Fly (Machine), 6 Feb 2026.');
  });

  const story = (...dates: [string, number, number][]) => said(calledStory(coastOf(...dates.flatMap(d => lifter(...d))), NOW));

  it('has words for none, one and all', () => {
    expect(story(['A', 5, 1], ['B', 6, 1], ['C', 4, 1], ['D', 7, 1]))
      .toBe('None of these 4 lifts took new ground in the 28 days to 24 Dec 2026. The longest since: C, 1 Apr 2026.');
    expect(story(['A', 5, 1], ['B', 6, 1], ['C', 4, 1], ['D', 12, 20]))
      .toBe('In the 28 days to 24 Dec 2026, 1 of these 4 lifts took new ground. The longest since: C, 1 Apr 2026.');
    expect(story(['A', 12, 1], ['B', 12, 2], ['C', 12, 3], ['D', 12, 20]))
      .toBe('All 4 lifts took new ground in the 28 days to 24 Dec 2026.');
  });

  it('counts 28 calendar days, the last one included', () => {
    const others: [string, number, number][] = [['A', 5, 1], ['B', 6, 1], ['C', 4, 1]];
    expect(story(...others, ['D', 11, 27])).toContain('1 of these 4');
    expect(story(...others, ['D', 11, 26])).toContain('None of these 4');
  });

  it('stays away with fewer than 4 dated lifts, however many are in use', () => {
    expect(story(['A', 5, 1], ['B', 6, 1], ['C', 4, 1])).toBeNull();
    const undated = ['X', 'Y', 'Z'].flatMap(title => lifter(title, 5, 1).slice(0, 3));
    const three = [...lifter('A', 5, 1), ...lifter('B', 6, 1), ...lifter('C', 4, 1)];
    expect(calledStory(coastOf(...three, ...undated), NOW)).toBeNull();
    expect(said(calledStory(coastOf(...three, ...undated, ...lifter('D', 12, 20)), NOW)))
      .toBe('In the 28 days to 24 Dec 2026, 1 of these 7 lifts took new ground. The longest since: C, 1 Apr 2026.');
    expect(calledStory([], NOW)).toBeNull();
  });

  it('names the most trained lift when two are equally long ago', () => {
    const both = [[1, 1], [1, 3], [1, 5], [4, 1]].map(([m, d], i) => session(at(m!, d!), ['Few', 50, 8 + i], ['Many', 60, 8 + i]));
    const lifts = coastOf(...both, session(at(4, 9), ['Many', 40, 5]), ...lifter('A', 5, 1), ...lifter('B', 6, 1));
    expect(calledStory(lifts, NOW)!.longest.lift.title).toBe('Many');
  });

  it.each(lifterNames)('holds for %s', name => {
    const book = bookOf(lifters[name]());
    const lifts = inUse(book);
    const dated = lifts.flatMap(l => lastCalled(l, book.now) ?? []);
    const story = calledStory(lifts, book.now);
    expect(story === null).toBe(dated.length < 4);
    if (['empty', 'oneWorkout', 'fiveWorkouts'].includes(name)) expect(story).toBeNull();
    if (!story) return;
    expect(story.longest.t).toBe(Math.min(...dated));
    expect(said(story)).not.toMatch(/stalled|stuck|plateau|NaN|undefined/i);
    expect(calledWords(story).longest === null).toBe(dated.every(t => dayOf(book.now) - dayOf(t) < 28));
  });

  it('names no lift that moved in those days as the longest since', () => {
    const book = bookOf(lifters.nullsAndEmpties());
    // The seventh never took new ground, so the oldest date belongs to one of the six.
    expect(said(calledStory(inUse(book), book.now))).toMatch(/^In the 28 days to \d+ Dec 2026, 6 of these 7 lifts took new ground\.$/);
  });
});

describe('the order of the cards', () => {
  const titles = (lifts: Lift[]) => lifts.map(l => l.title);

  it.each(['sample', ...lifterNames] as const)('is newest first for %s, without a date last, and most trained on a tie', name => {
    const book = name === 'sample' ? sampleBook() : bookOf(lifters[name]());
    const lifts = inUse(book);
    const before = [...lifts];
    const ordered = inOrder(lifts, 'ground', book.now);
    expect(lifts).toEqual(before);
    expect(titles(inOrder(lifts, 'trained', book.now))).toEqual(titles(lifts));
    expect(new Set(ordered)).toEqual(new Set(lifts));
    ordered.slice(1).forEach((next, i) => {
      const [a, b] = [ordered[i]!, next].map(l => lastCalled(l, book.now) ?? 0) as [number, number];
      expect(a).toBeGreaterThanOrEqual(b);
      if (a === b) expect(lifts.indexOf(ordered[i]!)).toBeLessThan(lifts.indexOf(next));
    });
  });

  it('ends the sample with the two lifts that have no date, in most-trained order', () => {
    const book = sampleBook();
    const lifts = inUse(book);
    const last = inOrder(lifts, 'ground', book.now).slice(-2);
    expect(last.every(l => lastCalled(l, book.now) === null)).toBe(true);
    expect(new Set(last)).toEqual(new Set([liftOf(book, 'Overhead Triceps Extension'), liftOf(book, 'Single Arm Triceps Pushdown')]));
    expect(last).toEqual(lifts.filter(l => last.includes(l)));
  });

  it('has a label and an announcement for each choice, the default first', () => {
    expect(LIFT_ORDERS.map(o => [o.id, o.label, o.said])).toEqual([
      ['trained', 'Most trained', 'Ordered by most trained.'], ['ground', 'Latest new ground', 'Ordered by latest new ground.'],
    ]);
  });
});

describe('the date line of a card', () => {
  it('follows the timeline in both orders', () => {
    const book = sampleBook();
    const lat = liftOf(book, 'Lat Pulldown');
    const line = (lift: Lift, order: 'trained' | 'ground', t: number) => plain(cardDate(lift, order, t));
    expect(line(lat, 'trained', book.now)).toBe('Last done 15 Dec 2026');
    expect(line(lat, 'ground', book.now)).toBe('New ground 11 Aug 2026');
    expect(line(liftOf(book, 'Overhead Triceps Extension'), 'ground', book.now)).toBe('No new ground called yet');
    const earlier = lastCalled(lat, at(8, 10))!;
    expect(line(lat, 'ground', at(8, 10))).toBe(`New ground ${day(earlier)}`);
    expect(line(lat, 'ground', lat.firstT)).toBe('No new ground called yet');
    expect(line(lat, 'ground', lat.firstT - 1)).toBe(line(lat, 'trained', lat.firstT - 1));
  });
});
