import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { LiftSet, Workout } from '../../src/types';
import { AWKWARD_NAMES, FIXTURE_NOW, lifterNames, lifters } from './lifters';

const DAY = 86_400_000;
const exercisesOf = (ws: Workout[]) => ws.flatMap((w) => w.exercises);
const setsOf = (ws: Workout[]) => exercisesOf(ws).flatMap((e) => e.sets);
const titlesOf = (ws: Workout[]) => new Set(exercisesOf(ws).map((e) => e.title));
const startsOf = (ws: Workout[]) => ws.map((w) => Date.parse(w.start));
const gapsOf = (ws: Workout[]) => startsOf(ws).slice(1).map((t, i) => (t - startsOf(ws)[i]!) / DAY);
const isNumOrNull = (x: unknown) => x === null || (typeof x === 'number' && Number.isFinite(x) && x >= 0);

/** First working set of each day a lift was trained, in array order. */
function topSets(ws: Workout[], title: string): { kg: number; reps: number }[] {
  return exercisesOf(ws).filter((e) => e.title === title)
    .map((e) => e.sets.find((s) => s.type === 'normal')!)
    .map((s) => ({ kg: s.kg!, reps: s.reps! }));
}
const oneRepMax = (s: { kg: number; reps: number }) => s.kg * (1 + s.reps / 30);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('determinism', () => {
  it('uses neither Math.random nor the clock, and does not depend on call order', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const random = vi.spyOn(Math, 'random');
    const first = lifterNames.map((n) => JSON.stringify(lifters[n]()));
    vi.setSystemTime(Date.parse('2031-05-05T00:00:00Z'));
    const second = [...lifterNames].reverse().map((n) => JSON.stringify(lifters[n]())).reverse();
    expect(second.every((s, i) => s === first[i])).toBe(true);
    expect(random).not.toHaveBeenCalled();
  });

  it('returns fresh objects, so one test cannot spoil another', () => {
    const a = lifters.fiveWorkouts();
    a[0]!.exercises[0]!.sets[0]!.kg = 9999;
    expect(lifters.fiveWorkouts()[0]!.exercises[0]!.sets[0]!.kg).not.toBe(9999);
  });
});

describe.each(lifterNames)('%s matches the Workout contract', (name) => {
  it('has exactly the contract fields with sane values', () => {
    const ws = lifters[name]();
    expectTypeOf(ws).toEqualTypeOf<Workout[]>();
    expect(new Set(ws.map((w) => w.id)).size).toBe(ws.length);
    const bad: string[] = [];
    const check = (ok: boolean, what: string) => { if (!ok) bad.push(what); };
    const setKeys = 'index,kg,km,reps,rpe,sec,type';
    for (const w of ws) {
      check(Object.keys(w).sort().join() === 'end,exercises,id,start,title', `${w.id} keys`);
      check(typeof w.id === 'string' && typeof w.title === 'string', `${w.id} strings`);
      check(new Date(w.start).toISOString() === w.start && new Date(w.end).toISOString() === w.end, `${w.id} ISO dates`);
      check(w.start < w.end && Date.parse(w.end) <= FIXTURE_NOW, `${w.id} time range`);
      for (const e of w.exercises) {
        check(Object.keys(e).sort().join() === 'sets,templateId,title', `${w.id} exercise keys`);
        check(typeof e.title === 'string' && e.title.length > 0, `${w.id} exercise title`);
        check(e.templateId === null || /^[0-9A-F]{8}$/.test(e.templateId), `${w.id} templateId`);
        e.sets.forEach((s: LiftSet, i) => {
          const at = `${w.id} ${e.title} set ${i}: ${JSON.stringify(s)}`;
          check(Object.keys(s).sort().join() === setKeys && s.index === i, at);
          check(['normal', 'warmup', 'dropset', 'failure'].includes(s.type), at);
          check([s.kg, s.reps, s.km, s.sec, s.rpe].every(isNumOrNull), at);
          check(s.reps === null || Number.isInteger(s.reps), at);
          check(s.rpe === null || (s.rpe >= 6 && s.rpe <= 10 && Number.isInteger(s.rpe * 2)), at);
        });
      }
    }
    expect(bad).toEqual([]);
  });

  it.skipIf(name === 'shuffledOrder' || name === 'empty')('runs oldest first and ends the day of FIXTURE_NOW', () => {
    const starts = startsOf(lifters[name]());
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(FIXTURE_NOW - starts.at(-1)!).toBeLessThan(DAY);
  });
});

describe('believable progress', () => {
  it.each(['fortyNoEffort', 'sixHundred', 'fifteenHundred', 'pounds', 'ninetyExercises', 'awkwardNames'] as const)('%s gets stronger on every lift, in small steps', (name) => {
    const ws = lifters[name]();
    for (const title of titlesOf(ws)) {
      const tops = topSets(ws, title);
      const quarter = Math.max(1, Math.floor(tops.length / 4));
      const strength = tops.map(oneRepMax);
      expect(mean(strength.slice(-quarter)), title).toBeGreaterThan(mean(strength.slice(0, quarter)));
      for (let i = 1; i < tops.length; i++) {
        expect(Math.abs(tops[i]!.kg / tops[i - 1]!.kg - 1), `${title} day ${i}`).toBeLessThan(0.16);
        expect(Math.abs(strength[i]! / strength[i - 1]! - 1), `${title} day ${i}`).toBeLessThan(0.13);
      }
    }
  });

  it('slows down with training age', () => {
    const s = topSets(lifters.fifteenHundred(), 'Bench Press (Barbell)').map(oneRepMax);
    const at = (i: number) => mean(s.slice(i, i + 20));
    expect(at(100) - at(0)).toBeGreaterThan(3 * (at(480) - at(380)));
  });

  it('includes every set type', () => {
    expect(new Set(setsOf(lifters.sixHundred()).map((s) => s.type))).toEqual(new Set(['normal', 'warmup', 'dropset', 'failure']));
  });
});

describe('special properties', () => {
  it('ordinaryLast ends with sets that had all been beaten before', () => {
    const ws = lifters.ordinaryLast();
    const earlier = exercisesOf(ws.slice(0, -1));
    for (const e of ws.at(-1)!.exercises) for (const s of e.sets.filter((x) => x.type !== 'warmup')) {
      const old = earlier.filter((x) => x.title === e.title).flatMap((x) => x.sets).filter((x) => x.type !== 'warmup');
      expect(old.some((x) => x.kg! >= s.kg! && x.reps! >= s.reps! && (x.kg! > s.kg! || x.reps! > s.reps!))).toBe(true);
    }
  });

  it('bodyweightLast ends without a weight, after sessions with one', () => {
    const ws = lifters.bodyweightLast();
    expect(setsOf(ws.slice(-1)).every((s) => s.kg === null)).toBe(true);
    expect(setsOf(ws.slice(0, -1)).every((s) => s.kg! > 0)).toBe(true);
  });

  it.each([['empty', 0], ['oneWorkout', 1], ['fiveWorkouts', 5], ['fortyNoEffort', 40], ['sixHundred', 600], ['fifteenHundred', 1500]] as const)('%s has %i workouts', (name, n) => {
    expect(lifters[name]()).toHaveLength(n);
  });

  it('fortyNoEffort never rates effort, while others do', () => {
    expect(setsOf(lifters.fortyNoEffort()).every((s) => s.rpe === null)).toBe(true);
    expect(setsOf(lifters.sixHundred()).some((s) => s.rpe !== null)).toBe(true);
  });

  it('pounds are whole or half plates in lb and untidy in kg', () => {
    const kgs = setsOf(lifters.pounds()).map((s) => s.kg!);
    expect(kgs).toContain(61.23497);
    for (const kg of kgs) {
      const lb = kg / 0.45359237;
      expect(Math.abs(lb - Math.round(lb / 2.5) * 2.5)).toBeLessThan(1e-4);
    }
  });

  it('bodyweightOnly logs null and 0, never a load, and gains reps', () => {
    const ws = lifters.bodyweightOnly();
    expect(new Set(setsOf(ws).map((s) => s.kg))).toEqual(new Set([null, 0]));
    const pullUps = topSets(ws, 'Pull Up').map((s) => s.reps);
    expect(pullUps.at(-1)).toBeGreaterThan(pullUps[0]!);
  });

  it('assistedMachine improves by needing less help', () => {
    const ws = lifters.assistedMachine();
    for (const title of ['Pull Up (Assisted)', 'Triceps Dip (Assisted)']) {
      const kgs = topSets(ws, title).map((s) => s.kg);
      expect(kgs).toEqual([...kgs].sort((a, b) => b - a));
      expect(kgs.at(-1)).toBeLessThan(kgs[0]!);
    }
  });

  it('cardioAndTimed has time or distance and nothing to map', () => {
    const sets = setsOf(lifters.cardioAndTimed());
    expect(sets.every((s) => s.kg === null && s.reps === null && s.sec! > 0)).toBe(true);
    expect(sets.some((s) => s.km! > 0)).toBe(true);
    expect(sets.some((s) => s.km === null)).toBe(true);
  });

  it('sixMonthBreak has one long gap, comes back lighter, then recovers', () => {
    const ws = lifters.sixMonthBreak();
    const gaps = gapsOf(ws);
    expect(gaps.filter((g) => g > 7)).toHaveLength(1);
    expect(gaps[69]).toBeGreaterThan(182);
    const before = topSets(ws.slice(0, 70), 'Squat (Barbell)').at(-1)!;
    const after = topSets(ws.slice(70), 'Squat (Barbell)');
    expect(oneRepMax(after[0]!)).toBeLessThan(oneRepMax(before) * 0.9);
    expect(oneRepMax(after.at(-1)!)).toBeGreaterThan(oneRepMax(after[0]!) * 1.1);
  });

  it.each([['Bench Press (Barbell)', 700], ['Leg Curl (Machine)', 400]] as const)('typos: %s has one %i kg slip that the PRD rule should flag', (title, slip) => {
    const sets = exercisesOf(lifters.typos()).filter((e) => e.title === title).flatMap((e) => e.sets);
    const at = sets.findIndex((s) => s.kg === slip);
    expect(sets.filter((s) => s.kg === slip)).toHaveLength(1);
    expect(Math.max(...sets.slice(0, at).map((s) => s.kg!))).toBe(slip / 10);
    expect(sets.length - at).toBeGreaterThan(20);
    expect(Math.max(...sets.slice(at + 1).map((s) => s.kg!))).toBeLessThan(slip * 0.85);
  });

  it('typos: the only wild values are the two slips', () => {
    expect(setsOf(lifters.typos()).filter((s) => s.kg! > 200).map((s) => s.kg).sort()).toEqual([400, 700]);
  });

  it('sameExerciseTwice repeats a lift as a separate entry in every workout', () => {
    for (const w of lifters.sameExerciseTwice()) {
      const [first, last] = [w.exercises[0]!, w.exercises.at(-1)!];
      expect(last).not.toBe(first);
      expect([last.title, last.templateId]).toEqual([first.title, first.templateId]);
      expect(last.sets.length).toBeGreaterThan(0);
    }
  });

  it('shuffledOrder is neither oldest first nor newest first', () => {
    const gaps = gapsOf(lifters.shuffledOrder());
    expect(gaps.some((g) => g < 0) && gaps.some((g) => g > 0)).toBe(true);
  });

  it('awkwardNames covers length, scripts, direction, emoji and markup', () => {
    const titles = titlesOf(lifters.awkwardNames());
    expect(titles).toEqual(new Set(Object.values(AWKWARD_NAMES)));
    const all = [...titles].join('\n');
    expect(Math.max(...[...titles].map((t) => t.length))).toBeGreaterThan(250);
    for (const re of [/\p{Script=Arabic}/u, /\p{Script=Hebrew}/u, /\p{Script=Katakana}/u, /\p{Script=Devanagari}/u, /\p{Extended_Pictographic}/u, /\u200d/, /\p{M}/u, /<img/]) {
      expect(all).toMatch(re);
    }
    expect(exercisesOf(lifters.awkwardNames()).every((e) => e.templateId === null)).toBe(true);
  });

  it('ninetyExercises has 90 lifts, each trained on 10 days', () => {
    const counts = new Map<string, number>();
    for (const e of exercisesOf(lifters.ninetyExercises())) counts.set(e.title, (counts.get(e.title) ?? 0) + 1);
    expect(counts.size).toBe(90);
    expect(new Set(counts.values())).toEqual(new Set([10]));
  });

  it('sometimesWeighted drops the weight of two lifts and goes on without it', () => {
    const ws = lifters.sometimesWeighted();
    const lastWith = (title: string) => ws.findLast((w) => w.exercises.some((e) => e.title === title && e.sets.some((s) => s.kg! > 0)))!.start;
    expect([lastWith('Pull Up') < '2026-07-27', lastWith('Chin Up') < '2026-12-06']).toEqual([true, true]);
    expect(ws.at(-1)!.exercises.map((e) => e.title)).toEqual(['Seated Cable Row', 'Pull Up', 'Chin Up']);
  });

  it('nullsAndEmpties has empty workouts, empty exercises, blank and half-filled sets, and good sets', () => {
    const ws = lifters.nullsAndEmpties();
    const sets = setsOf(ws);
    expect(ws.some((w) => w.exercises.length === 0)).toBe(true);
    expect(exercisesOf(ws).some((e) => e.sets.length === 0)).toBe(true);
    expect(sets.some((s) => s.kg === null && s.reps === null && s.km === null && s.sec === null)).toBe(true);
    expect(sets.some((s) => s.kg !== null && s.reps === null)).toBe(true);
    expect(sets.some((s) => s.kg === null && s.reps !== null)).toBe(true);
    expect(sets.some((s) => s.reps === 0)).toBe(true);
    expect(sets.some((s) => s.kg! > 0 && s.reps! > 0)).toBe(true);
  });
});
