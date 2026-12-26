import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, lifterNames, lifters, type LifterName } from '../../tests/fixtures/lifters';
import type { Lift, Workout } from '../types';
import { effort, engine } from './adapters/engine';
import { Book } from './book';
import { dayOf, endOfDay, parseDay } from './format';
import { lastTime, lastTimeWords, startingSpot, stepFrom, stepperLabel, stepValues, type Way } from './last-time';
import { parseRoute } from './router';
import { cornerOf, liftNow, stateWords, summaryWords } from './words';

const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const WAYS: Way[] = ['lighter', 'heavier', 'fewer', 'more'];

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});

const sampleBook = () => new Book(sample, { sample: true, username: null, clock: 0 });
const connected = (workouts: Workout[]) => new Book(workouts, { sample: false, username: 'ann', clock: FIXTURE_NOW, syncedAt: FIXTURE_NOW });
const bookOf = (name: LifterName) => connected(lifters[name]());
const pulldown = (book: Book) => book.liftAt('lat-pulldown-cable')!;
const mostRepsOf = (lift: Lift) => Math.max(...lift.marks.map(m => Math.floor(m.reps))) + 1;
const line = (lift: Lift, t: number) => {
  const last = lastTime(lift, t);
  return last && plain(lastTimeWords(lift, last, 'kg').text);
};

/** One workout of one lift. `sets` are kg and reps; null kg is a set without a weight. */
const session = (id: string, start: string, sets: [number | null, number][]): Workout => ({
  id, title: 'Day', start, end: start,
  exercises: [{ title: 'Press', templateId: 'P', sets: sets.map(([kg, reps], index) => ({ index, type: 'normal', kg, reps, km: null, sec: null, rpe: null })) }],
});
const pressOf = (...workouts: Workout[]) => engine.buildCoast(workouts).lifts[0]!;

describe('the last-time line', () => {
  it('gives the sets of the latest session in the sample', () => {
    const book = sampleBook();
    const last = lastTime(pulldown(book), book.now)!;
    const words = lastTimeWords(pulldown(book), last, 'kg');
    expect(plain(words.text)).toBe('Last time, 15 Dec 2026: 50 kg × 15, 15');
    expect(plain(words.link)).toBe('Last time, 15 Dec 2026');
    expect(plain(words.sets)).toBe('50 kg × 15, 15');
    expect(last.workoutId).toBe('sample-0589');
    expect(plain(lastTimeWords(pulldown(book), last, 'lb').sets)).toBe('110.2 lb × 15, 15');
  });

  it('follows the timeline', () => {
    const lift = pulldown(sampleBook());
    expect(line(lift, parseDay('2026-08-11')!)).toBe('Last time, 11 Aug 2026: 65 kg × 15, 15, 8');
    expect(line(lift, parseDay('2026-12-14')!)).toBe('Last time, 11 Dec 2026: 45 kg × 15, 15');
    expect(lastTime(lift, endOfDay(lift.firstT, -1))).toBeNull();
    expect(lastTime(lift, lift.firstT)!.t).toBe(lift.firstT);
  });

  it('leaves hidden sets out, and moves to the session before when none is left', () => {
    const book = sampleBook();
    const [first, second] = lastTime(pulldown(book), book.now)!.marks;
    book.hide(first!, true);
    expect(line(pulldown(book), book.now)).toBe('Last time, 15 Dec 2026: 50 kg × 15');
    book.hide(second!, true);
    expect(line(pulldown(book), book.now)).toBe('Last time, 11 Dec 2026: 45 kg × 15, 15');
    expect(plain(stepperLabel(startingSpot(pulldown(book), lastTime(pulldown(book), book.now)), 'kg'))).toContain('from 45 kg for 15 reps');
    book.hide(first!, false);
    expect(line(pulldown(book), book.now)).toBe('Last time, 15 Dec 2026: 50 kg × 15');
  });

  it('works for a lift with one session', () => {
    const book = bookOf('oneWorkout');
    for (const lift of book.coast.lifts) {
      const last = lastTime(lift, book.now)!;
      expect(last.marks).toEqual(lift.marks);
      expect(last.workoutId).toBe(book.sessions[0]);
    }
  });

  it('takes the later of two sessions on one day, also when they share a start', () => {
    const lift = pressOf(session('a', '2026-03-01T08:00:00', [[60, 5]]), session('b', '2026-03-01T18:00:00', [[40, 10], [40, 9]]));
    expect(line(lift, parseDay('2026-03-01')!)).toBe('Last time, 1 Mar 2026: 40 kg × 10, 9');
    expect(startingSpot(lift, lastTime(lift, parseDay('2026-03-01')!))).toEqual({ kg: 40, reps: 10 });
    expect(lastTime(lift, new Date('2026-03-01T12:00:00').getTime())!.workoutId).toBe('a');
    const tied = pressOf(session('b', '2026-03-01T08:00:00', [[40, 10]]), session('a', '2026-03-01T08:00:00', [[60, 5]]));
    expect(lastTime(tied, tied.lastT)).toMatchObject({ workoutId: 'b', marks: [{ kg: 40 }] });
  });

  it('joins an exercise done twice in one session', () => {
    const book = bookOf('sameExerciseTwice');
    const twice = book.workouts.at(-1)!;
    const title = twice.exercises.at(-1)!.title;
    const lift = book.coast.lifts.find(l => l.title === title)!;
    const working = twice.exercises.filter(e => e.title === title).flatMap(e => e.sets).filter(s => s.type !== 'warmup');
    expect(lastTime(lift, book.now)!.marks.map(m => [m.kg, m.reps])).toEqual(working.map(s => [s.kg, s.reps]));
  });

  it('says "with weight" where the lift was also done without one', () => {
    const lift = pressOf(session('a', '2026-03-01T08:00:00', [[10, 5]]), session('b', '2026-03-05T08:00:00', [[null, 12]]));
    expect(line(lift, parseDay('2026-03-06')!)).toBe('Last with weight, 1 Mar 2026: 10 kg × 5');
  });

  it('is right for every lift of every lifter at any date', () => {
    const books = [sampleBook(), ...lifterNames.filter(n => n !== 'fifteenHundred').map(bookOf)];
    for (const book of books) for (const lift of book.coast.lifts) {
      const mostReps = mostRepsOf(lift);
      for (const t of [book.now, endOfDay(lift.firstT, -1), endOfDay(lift.firstT, 30), endOfDay(lift.firstT, 200)]) {
        const last = lastTime(lift, t);
        const start = startingSpot(lift, last);
        expect(lift.weights).toContain(start.kg);
        for (const way of WAYS) expect(stepFrom(lift, mostReps, start, way)).not.toEqual(start);
        // There is always room above the most reps ever done.
        expect(stepFrom(lift, mostReps, start, 'more')).not.toBeNull();
        if (!last) {
          expect(lift.marks.some(m => m.t <= t)).toBe(false);
          continue;
        }
        expect(last.t).toBe(liftNow(lift, book.coast, t).lastDone);
        expect(line(lift, t)).not.toMatch(/undefined|null|NaN/);
        const sure = last.marks.filter(m => !lift.suspects.includes(m)).map(m => ({ kg: cornerOf(lift, m).kg, reps: Math.floor(m.reps) }));
        if (sure.length > 0) {
          expect(sure).toContainEqual(start);
          expect(effort(start)).toBe(Math.max(...sure.map(effort)));
        }
      }
    }
  });

  it('links to the session, and for a connected account keeps its id after the #', () => {
    const book = sampleBook();
    expect(book.sessionHref(lastTime(pulldown(book), book.now)!.workoutId)).toBe('/sample/session/sample-0589');
    let withId = 0;
    for (const name of ['fortyNoEffort', 'sixHundred'] as const) {
      const own = bookOf(name);
      for (const lift of own.coast.lifts) {
        const { workoutId } = lastTime(lift, own.now)!;
        const url = new URL(own.sessionHref(workoutId), 'https://x.test');
        expect(url.pathname + url.search).toBe('/session');
        const { id } = parseRoute(url);
        if (id) withId++;
        expect(id ?? own.openingSession).toBe(workoutId);
      }
    }
    expect(withId).toBeGreaterThan(0);
  });
});

describe('the starting spot of the buttons', () => {
  const taps = (lift: Lift, ways: Way[]) => ways.reduce((at, way) => stepFrom(lift, mostRepsOf(lift), at, way)!, startingSpot(lift, lastTime(lift, lift.lastT)));

  it('starts at the hardest set of last time, and the first tap moves one step', () => {
    const lift = pulldown(sampleBook());
    expect(taps(lift, [])).toEqual({ kg: 50, reps: 15 });
    expect(taps(lift, ['more'])).toEqual({ kg: 50, reps: 16 });
    expect(taps(lift, ['fewer'])).toEqual({ kg: 50, reps: 14 });
    expect(taps(lift, ['heavier'])).toEqual({ kg: 55, reps: 15 });
    expect(taps(lift, ['lighter'])).toEqual({ kg: 45, reps: 15 });
    expect(taps(lift, ['heavier', 'heavier', 'fewer', 'fewer', 'fewer'])).toEqual({ kg: 60, reps: 12 });
  });

  it('follows the timeline while nothing is picked', () => {
    const lift = pulldown(sampleBook());
    expect(startingSpot(lift, lastTime(lift, parseDay('2026-08-11')!))).toEqual({ kg: 65, reps: 15 });
  });

  it('goes by effort, not by weight, and takes the heavier set on a tie', () => {
    // 60 x 5 comes to 70 and 50 x 15 to 75.
    const lift = pressOf(session('a', '2026-03-01T08:00:00', [[60, 5], [50, 15]]));
    expect(startingSpot(lift, lastTime(lift, lift.lastT))).toEqual({ kg: 50, reps: 15 });
    // 40 x 15 and 45 x 10 both come to 60.
    const tied = pressOf(session('a', '2026-03-01T08:00:00', [[40, 15], [45, 10]]));
    expect(startingSpot(tied, lastTime(tied, tied.lastT))).toEqual({ kg: 45, reps: 10 });
  });

  it('ignores a possible typo, until the lifter says it is right', () => {
    const book = bookOf('typos');
    const typos = book.coast.lifts.flatMap(lift => lift.suspects.map(mark => ({ key: lift.key, mark })));
    expect(typos.length).toBe(2);
    for (const { key, mark } of typos) {
      const lift = book.lift(key)!;
      const last = lastTime(lift, mark.t)!;
      expect(last.marks).toContain(mark);
      expect(startingSpot(lift, last).kg).toBeLessThan(mark.kg / 2);
      book.keep(mark);
      expect(startingSpot(book.lift(key)!, lastTime(book.lift(key)!, mark.t))).toEqual({ kg: mark.kg, reps: mark.reps });
    }
  });

  it('uses the first set when every set that day may be a typo', () => {
    const lift = pressOf(session('a', '2026-03-01T08:00:00', [[50, 8]]), session('b', '2026-03-03T08:00:00', [[500, 5], [500, 8]]));
    const last = lastTime(lift, lift.lastT)!;
    expect(startingSpot(lift, last, last.marks)).toEqual({ kg: 500, reps: 5 });
  });

  it('marks a step off the map as unavailable', () => {
    const lift = pressOf(session('a', '2026-03-01T08:00:00', [[50, 1]]));
    const start = startingSpot(lift, lastTime(lift, lift.lastT));
    expect(WAYS.map(way => stepFrom(lift, 2, start, way))).toEqual([null, null, null, { kg: 50, reps: 2 }]);
    expect(stepFrom(lift, 2, { kg: 50, reps: 2 }, 'more')).toBeNull();
  });

  it('puts near-equal weights in one column', () => {
    const lift = pressOf(session('a', '2026-03-01T08:00:00', [[61.23, 5], [70, 1]]), session('b', '2026-03-03T08:00:00', [[61.235, 5]]));
    const start = startingSpot(lift, lastTime(lift, lift.lastT));
    expect(start).toEqual({ kg: 61.23, reps: 5 });
    expect(stepFrom(lift, 6, start, 'heavier')).toEqual({ kg: 70, reps: 5 });
  });

  it('starts at the lightest weight before the first set', () => {
    expect(startingSpot(pulldown(sampleBook()), null)).toEqual({ kg: 20, reps: 1 });
  });

  it('reaches every weight of a lift with 32 of them', () => {
    const lift = sampleBook().coast.lifts.find(l => l.weights.length === 32)!;
    expect(lift.title).toMatch(/^Leg Press/);
    const seen: number[] = [];
    for (let at = stepFrom(lift, 99, { kg: lift.weights[0]!, reps: 11 }, 'fewer'); at; at = stepFrom(lift, 99, at, 'heavier')) seen.push(at.kg);
    expect(seen).toEqual(lift.weights);
  });

  it('shows real numbers and says them', () => {
    const { weight, reps } = stepValues({ kg: 50, reps: 15 }, 'kg');
    expect([plain(weight), plain(reps)]).toEqual(['50 kg', '15 reps']);
    expect(plain(stepValues({ kg: 50, reps: 1 }, 'lb').reps)).toBe('1 rep');
    expect(plain(stepperLabel({ kg: 50, reps: 15 }, 'kg'))).toBe('Look up a weight and rep count, starting from 50 kg for 15 reps');
    expect(stepperLabel(null, 'kg')).toBe('Look up a weight and rep count');
  });
});

describe('the lower text beside the last-time line', () => {
  it('drops only the date the line already gives', () => {
    const states = new Set<string>();
    for (const book of [sampleBook(), bookOf('fiveWorkouts'), bookOf('sixMonthBreak'), bookOf('sometimesWeighted')]) for (const lift of book.coast.lifts) {
      for (let t = book.coast.firstT; t <= book.now; t = endOfDay(t, 41)) {
        const now = liftNow(lift, book.coast, t);
        const before = stateWords(now, lift, t, book.now, 'kg').map(plain);
        const after = stateWords(now, lift, t, book.now, 'kg', '', true).map(plain);
        if (!lastTime(lift, t)) {
          expect(after).toEqual(before);
          continue;
        }
        states.add(now.state);
        const expected = before.map(text => text.replace(/ Last done( with weight)? \d+ \w+ \d{4}(, [\d,]+ days? earlier)?\.(?= Nothing|$)/, ''));
        // The summary above the map says that a lift is retired.
        if (now.state === 'retired') expect(expected.shift()).toMatch(/^Retired\./);
        expect(after).toEqual(expected);
        expect(after.join(' ')).not.toMatch(/Last done|Retired/);
        const { lately } = summaryWords(lift, now, t, 'kg', { unweighted: book.unweighted(lift), told: true });
        const plainly = summaryWords(lift, now, t, 'kg', { unweighted: book.unweighted(lift) }).lately;
        expect(lately.colour).toBe(plainly.colour);
        // The date stays when it is of later sets without a weight, which the line does not show.
        const later = lift.bare.some(at => at <= t && dayOf(at) > dayOf(now.lastDone!));
        if (now.state === 'retired') expect(lately.text).toBe(later ? plainly.text : 'training went on without it');
        else expect(lately.text).toBe(plainly.text.replace(/^nothing\. Last .*/, 'nothing'));
        expect(after.join(' ')).not.toMatch(/ {2}| $/);
      }
    }
    expect([...states].sort()).toEqual(['active', 'charting', 'resting', 'retired']);
  });
});
