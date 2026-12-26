import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lifterNames, lifters } from '../../tests/fixtures/lifters';
import type { Corner, Lift, LiftSet, Mark, SetType, Workout, WorkoutExercise } from '../types';
import { engine } from './index';
import { tooLight } from './light';

const DAY = 86_400_000;
const T0 = new Date(2026, 0, 1, 12).getTime();
const at = (day: number) => T0 + day * DAY;

const set = (kg: number | null, reps: number | null, extra: Partial<LiftSet> = {}): LiftSet =>
  ({ index: 0, type: 'normal', kg, reps, km: null, sec: null, rpe: null, ...extra });
const exercise = (title: string, ...sets: LiftSet[]): WorkoutExercise =>
  ({ title, templateId: null, sets: sets.map((s, index) => ({ ...s, index })) });
const workout = (id: string, t: number, ...exercises: WorkoutExercise[]): Workout =>
  ({ id, title: `Workout ${id}`, start: new Date(t).toISOString(), end: new Date(t + 3_600_000).toISOString(), exercises });
/** One Bench workout per entry, each a list of [kg, reps], one day apart. */
const bench = (...days: [number, number][][]) =>
  days.map((sets, d) => workout(`w${d}`, at(d), exercise('Bench', ...sets.map(([kg, reps]) => set(kg, reps)))));
const only = (workouts: Workout[], hidden?: Set<string>): Lift => {
  const { lifts } = engine.buildCoast(workouts, hidden);
  expect(lifts).toHaveLength(1);
  return lifts[0]!;
};

function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function randomWorkouts(seed: number, count: number, lifts: number, setsPerLift: number): Workout[] {
  const next = random(seed);
  const int = (n: number) => Math.floor(next() * n);
  const types: SetType[] = ['normal', 'normal', 'normal', 'failure', 'dropset', 'warmup'];
  return Array.from({ length: count }, (_, i) =>
    workout(`w${i}`, at(int(count)) + int(3) * 3_600_000,
      ...Array.from({ length: lifts }, () => exercise(`Lift ${int(lifts)}`,
        ...Array.from({ length: setsPerLift }, () => {
          const kg = next() < 0.5 ? 20 + int(30) * 2.5 : Math.round((45 + int(20) * 5) * 0.45359237 * 100) / 100 + int(2) * 0.005;
          return set(next() < 0.03 ? null : kg, next() < 0.03 ? null : 1 + int(20), { type: types[int(types.length)]! });
        })))));
}

const covers = (m: Corner, kg: number, reps: number) => m.kg + 0.05 >= kg && m.reps >= reps;

function expectStaircase(edge: Corner[]) {
  for (let i = 1; i < edge.length; i++) {
    expect(edge[i]!.kg).toBeGreaterThan(edge[i - 1]!.kg + 0.05);
    expect(edge[i]!.reps).toBeLessThan(edge[i - 1]!.reps);
  }
}

/** Every cell of the lift's grid must agree with a plain scan over the marks. */
function expectEdge(edge: Corner[], marks: Mark[], lift: Lift) {
  expectStaircase(edge);
  const maxReps = Math.max(...lift.marks.map(m => m.reps));
  const wrong: string[] = [];
  for (const kg of lift.weights) {
    for (let reps = 1; reps <= maxReps + 1; reps++) {
      if (engine.isReached(edge, kg, reps) !== marks.some(m => covers(m, kg, reps))) wrong.push(`${kg}x${reps}`);
    }
  }
  expect(wrong).toEqual([]);
}

/** Every listed step is one rep past the most at its weight, and close to something done in the last three training days. */
function expectJustPast(lift: Lift) {
  const steps = engine.dryGround(lift, 100);
  expect(new Set(steps.map(s => s.kg)).size).toBe(steps.length);
  const dayName = (m: Mark) => new Date(m.t).toDateString();
  const days = [...new Set(lift.marks.map(dayName))].slice(-3);
  const recent = lift.marks.filter(m => days.includes(dayName(m)));
  const column = (kg: number) => lift.weights.filter(w => w <= kg).length;
  for (const { kg, reps } of steps) {
    expect(lift.weights).toContain(kg);
    expect(reps - 1).toBe(Math.floor(Math.max(...lift.marks.filter(m => covers(m, kg, 1)).map(m => m.reps))));
    expect(recent.some(m => Math.abs(column(m.kg) - column(kg)) <= 1 && Math.abs(m.reps - reps) <= 3)).toBe(true);
  }
}

function expectLiftMatchesBruteForce(lift: Lift, times: number[]) {
  expectEdge(lift.edge, lift.marks, lift);
  for (const t of times) {
    expectEdge(engine.edgeAt(lift, t), lift.marks.filter(m => m.t <= t), lift);
    expectEdge(engine.tideAt(lift, t), lift.marks.filter(m => m.t <= t && m.t > t - 42 * DAY), lift);
  }
  for (const kg of lift.weights) {
    for (const reps of [1, 5, 10, 15, 21]) {
      expect(engine.firstReached(lift, kg, reps, lift.lastT)?.mark).toBe(lift.marks.find(m => covers(m, kg, reps)));
    }
  }
  expectJustPast(lift);
  // The rule for a set that is too light has its own tests in src/app/typo.test.ts.
  const light = tooLight(lift.marks);
  const suspects = lift.marks.filter((m, i) => m === light || (lift.marks.slice(0, i).some(e => e !== light)
    && lift.marks.slice(0, i).every(e => e === light || m.kg > e.kg * 1.6 + 0.05)
    && lift.marks.slice(i + 1).every(l => l.kg + 0.05 < m.kg * 0.85)));
  expect(lift.suspects).toEqual(suspects);
}

describe('buildCoast', () => {
  it('handles no workouts and empty workouts', () => {
    expect(engine.buildCoast([])).toEqual({ lifts: [], notMapped: [], workouts: 0, firstT: 0, lastT: 0, starts: [] });
    const coast = engine.buildCoast([workout('a', at(1)), workout('b', at(0), exercise('Bench'))]);
    expect(coast).toMatchObject({ lifts: [], workouts: 2, firstT: at(0), lastT: at(1) });
  });

  it('skips workouts with an unreadable date and repeated ids', () => {
    const [a] = bench([[60, 8]]);
    const coast = engine.buildCoast([a!, a!, { ...a!, id: 'bad', start: 'soon' }]);
    expect(coast.workouts).toBe(1);
    expect(coast.lifts[0]!.marks).toHaveLength(1);
  });

  it('drops warm-ups and keeps normal, failure and dropset sets', () => {
    const types: SetType[] = ['warmup', 'normal', 'failure', 'dropset'];
    const lift = only([workout('a', at(0), exercise('Bench', ...types.map((type, i) => set(50 + i, 5, { type }))))]);
    expect(lift.marks.map(m => m.type)).toEqual(['normal', 'failure', 'dropset']);
  });

  it('says why a lift is not mapped', () => {
    const { lifts, notMapped } = engine.buildCoast([workout('a', at(0),
      exercise('Push Up', set(null, 20), set(0, 15)),
      exercise('Pull Up (Assisted)', set(30, 8)),
      exercise('Plank', set(10, null, { sec: 60 })),
      exercise('Running', set(null, null, { km: 5, sec: 1500 })),
      exercise('Squat', set(60, 5, { type: 'warmup' })),
      exercise('Row', set(null, null), set(40, 0)))]);
    expect(lifts).toEqual([]);
    expect(Object.fromEntries(notMapped.map(n => [n.title, n.reason]))).toEqual({
      'Push Up': 'bodyweight', 'Pull Up (Assisted)': 'assisted', Plank: 'timed-or-distance',
      Running: 'timed-or-distance', Squat: 'too-few-sets', Row: 'too-few-sets',
    });
  });

  it('merges an exercise that appears twice and gives each set its own id', () => {
    const lift = only([workout('a', at(0), exercise('Bench', set(60, 8)), exercise('Bench', set(60, 8)))]);
    expect(lift.marks).toHaveLength(2);
    expect(new Set(lift.marks.map(engine.markId)).size).toBe(2);
    expect(only([workout('a', at(0), exercise('Bench', set(60, 8)), exercise('Bench', set(60, 8)))],
      new Set([engine.markId(lift.marks[0]!)])).marks).toEqual([lift.marks[1]]);
  });

  it('counts days, not workouts, and puts the most trained lift first', () => {
    const coast = engine.buildCoast([
      workout('a', at(0), exercise('Row', set(40, 8))),
      workout('b', at(0) + 3_600_000, exercise('Row', set(40, 8))),
      workout('c', at(1), exercise('Squat', set(80, 5))),
      workout('d', at(2), exercise('Squat', set(80, 5))),
    ]);
    expect(coast.lifts.map(l => [l.title, l.days])).toEqual([['Squat', 2], ['Row', 1]]);
  });

  it('does not depend on the order workouts arrive in', () => {
    const workouts = randomWorkouts(7, 60, 3, 3);
    expect(engine.buildCoast([...workouts].reverse())).toEqual(engine.buildCoast(workouts));
  });

  it('treats near-equal pound weights as one', () => {
    const lift = only(bench([[61.23, 8]], [[61.235, 8]], [[61.23, 9]]));
    expect(lift.weights).toEqual([61.23]);
    expect(lift.edge).toEqual([{ kg: 61.23, reps: 9 }]);
    expect(lift.events).toHaveLength(2);
  });

  it('records each move of the edge', () => {
    const lift = only(bench([[60, 10]], [[60, 8]], [[80, 5], [80, 10]]));
    expect(lift.events.map(e => [e.t, e.corner, e.edge])).toEqual([
      [at(0), { kg: 60, reps: 10 }, [{ kg: 60, reps: 10 }]],
      [at(2), { kg: 80, reps: 5 }, [{ kg: 60, reps: 10 }, { kg: 80, reps: 5 }]],
      [at(2), { kg: 80, reps: 10 }, [{ kg: 80, reps: 10 }]],
    ]);
  });

  it('flags a lone jump until later sets confirm it', () => {
    expect(only(bench([[60, 8]], [[600, 8]], [[62.5, 8]])).suspects.map(m => m.kg)).toEqual([600]);
    expect(only(bench([[60, 8]], [[100, 8]], [[90, 8]])).suspects).toEqual([]);
    expect(only(bench([[60, 8]], [[100, 8]], [[120, 8]])).suspects).toEqual([]);
    expect(only(bench([[50, 8]], [[80, 8]])).suspects).toEqual([]);
  });

  it('does not hold a normal set against a slip far too light that came first', () => {
    const lift = only(bench([[7, 10], [50, 5]], [[40, 10]], [[40, 10]], [[40, 10]], [[40, 10]]));
    expect(lift.suspects.map(m => m.kg)).toEqual([7]);
    expect(only(bench([[7, 10], [50, 5]], [[400, 10]], [[40, 10]], [[40, 10]], [[40, 10]])).suspects.map(m => m.kg)).toEqual([7, 400]);
  });

  it('forgets a hidden set everywhere', () => {
    const workouts = bench([[60, 8]], [[600, 8]], [[62.5, 8]]);
    const lift = only(workouts, new Set([engine.markId(only(workouts).suspects[0]!)]));
    expect(lift.edge).toEqual([{ kg: 62.5, reps: 8 }]);
    expect(lift.suspects).toEqual([]);
  });
});

describe('reading a lift', () => {
  const lift = only(bench([[60, 10]], [[70, 8]], [[80, 5]]));

  it('gives the edge at a time', () => {
    expect(engine.edgeAt(lift, at(0) - 1)).toEqual([]);
    expect(engine.edgeAt(lift, at(1))).toEqual([{ kg: 60, reps: 10 }, { kg: 70, reps: 8 }]);
    expect(engine.edgeAt(lift, at(99))).toEqual(lift.edge);
  });

  it('lets the tide fall back', () => {
    expect(engine.tideAt(lift, at(2))).toEqual(lift.edge);
    expect(engine.tideAt(lift, at(43))).toEqual([{ kg: 80, reps: 5 }]);
    expect(engine.tideAt(lift, at(44))).toEqual([]);
    expect(engine.tideAt(lift, at(2), 1)).toEqual([{ kg: 80, reps: 5 }]);
  });

  it('dates a cell', () => {
    expect(engine.firstReached(lift, 65, 5, at(10))).toMatchObject({ mark: { kg: 70, reps: 8 }, daysAgo: 9 });
    expect(engine.firstReached(lift, 80, 6, at(10))).toBeNull();
    expect(engine.firstReached(lift, 80, 5, at(1))).toBeNull();
  });

  it('lists one rep past the most at each weight, nearest to the latest sets first', () => {
    expect(engine.dryGround(lift)).toEqual([{ kg: 60, reps: 11 }, { kg: 70, reps: 9 }, { kg: 80, reps: 6 }]);
    expect(engine.dryGround(lift, 1)).toEqual([{ kg: 60, reps: 11 }]);
    expect(engine.dryGround(lift, 0)).toEqual([]);
  });

  it('never jumps to a rep count from one old light set', () => {
    // 50 x 13 was once offered here, more than twice the best at 50 kg.
    const near = engine.dryGround(only(bench([[30, 12], [50, 6]], [[50, 6]], [[50, 5]], [[50, 6]])));
    expect(near).toEqual([{ kg: 50, reps: 7 }]);
  });

  it('lists nothing when the latest sets were well inside the mark', () => {
    expect(engine.dryGround(only(bench([[50, 20]], [[50, 8]], [[50, 8]], [[50, 8]])))).toEqual([]);
  });

  it.each(['the sample', ...lifterNames] as const)('%s: every step is just past the mark', name => {
    const workouts = name === 'the sample' ? JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[] : lifters[name]();
    engine.buildCoast(workouts).lifts.forEach(expectJustPast);
  });
});

describe('sessionReport', () => {
  const report = (workouts: Workout[], id = workouts.at(-1)!.id) =>
    engine.sessionReport(engine.buildCoast(workouts), workouts, id);
  const base: [number, number][][] = [[[60, 8]], [[70, 8]], [[80, 8]]];

  it('returns null for an unknown workout and no lifts for an empty one', () => {
    expect(report(bench(...base), 'nope')).toBeNull();
    expect(report([workout('a', at(0))])).toEqual({ workoutId: 'a', title: 'Workout a', t: at(0), lifts: [] });
  });

  it('is still charting until three earlier days', () => {
    expect(report(bench(...base))!.lifts[0]).toMatchObject({ status: 'still-charting', newCorners: [], onceBest: null });
    const sameDay = bench(...base).map((w, i) => ({ ...w, start: new Date(at(0) + i * 60_000).toISOString() }));
    const next = workout('next', at(1), exercise('Bench', set(90, 8)));
    expect(report([...sameDay, next])!.lifts[0]!.status).toBe('still-charting');
  });

  it('tells new ground, at the mark and below apart', () => {
    const lift = (...sets: [number, number][]) => report(bench(...base, sets))!.lifts[0]!;
    expect(lift([80, 9], [80, 10], [90, 3])).toMatchObject({
      status: 'new-ground', newCorners: [{ kg: 80, reps: 10 }, { kg: 90, reps: 3 }],
    });
    expect(lift([80, 8])).toMatchObject({ status: 'at-the-mark', newCorners: [], onceBest: null });
    expect(lift([70, 8]).status).toBe('below');
  });

  it('names an old mark for the hardest set that has one', () => {
    const { onceBest } = report(bench(...base, [[70, 8], [60, 8]]))!.lifts[0]!;
    expect(onceBest).toMatchObject({ set: { kg: 70, reps: 8 }, date: at(1), edgeSet: { kg: 70, reps: 8 } });
  });

  it('stays silent when only a lesser set has an old mark', () => {
    expect(report(bench(...base, [[80, 8], [70, 8], [75, 8]]))!.lifts[0]!.onceBest).toBeNull();
  });

  it('looks past days whose edge the set neither matched nor fell inside', () => {
    const history: [number, number][][] = [[[50, 5]], [[60, 5]], [[60, 10]]];
    expect(report(bench(...history, [[55, 6]]))!.lifts[0]!.onceBest).toMatchObject({ set: { kg: 55, reps: 6 }, date: at(0), edgeSet: { kg: 50, reps: 5 } });
  });

  it('ignores a set that was only the best partway through a session', () => {
    const lift = report(bench([[60, 8], [70, 8]], [[70, 8]], [[80, 8]], [[60, 8]]))!.lifts[0]!;
    expect(lift.onceBest).toBeNull();
  });

  it('judges an old workout only by what came before it', () => {
    expect(report(bench(...base, [[85, 8]], [[100, 8]]), 'w3')!.lifts[0]!.status).toBe('new-ground');
  });

  it('keeps the order of the workout', () => {
    const workouts = [workout('a', at(0), exercise('Squat', set(80, 5))), workout('b', at(1), exercise('Bench', set(60, 8)), exercise('Squat', set(80, 5)))];
    expect(report(workouts)!.lifts.map(l => l.title)).toEqual(['Bench', 'Squat']);
  });
});

function expectReportsMatchBruteForce(workouts: Workout[]) {
  const coast = engine.buildCoast(workouts);
  for (const { id } of workouts) {
    for (const lift of engine.sessionReport(coast, workouts, id)!.lifts) {
      const { marks } = coast.lifts.find(l => l.key === lift.key)!;
      const today = marks.filter(m => m.workoutId === id);
      const before = marks.slice(0, marks.indexOf(today[0]!));
      const dayName = (m: Mark) => new Date(m.t).toDateString();
      const days = new Set(before.map(dayName));
      days.delete(dayName(today[0]!));
      const isNew = today.some(m => !before.some(b => covers(b, m.kg, m.reps)));
      expect(lift.status === 'still-charting').toBe(days.size < 3);
      if (lift.status !== 'still-charting') expect(lift.status === 'new-ground').toBe(isNew);
      if (lift.onceBest) {
        const { set: easy, edgeSet, date } = lift.onceBest;
        expect(covers(easy, edgeSet.kg, edgeSet.reps)).toBe(true);
        expect(dayName(edgeSet)).not.toBe(dayName(easy));
        const known = marks.filter(m => m.t <= date);
        expect(known.some(m => covers(m, easy.kg, easy.reps) && !covers(easy, m.kg, m.reps))).toBe(false);
        expect(before.some(m => covers(m, easy.kg, easy.reps) && !covers(easy, m.kg, m.reps))).toBe(true);
      }
    }
  }
}

/** How many times longer building takes than copying the same workouts, both at their fastest. A busy or slow computer slows both alike. */
function timesACopy(workouts: Workout[]): number {
  const best = [Infinity, Infinity];
  const jobs = [() => engine.buildCoast(workouts), () => JSON.parse(JSON.stringify(workouts)) as unknown];
  for (let i = 0; i < 25; i++) jobs.forEach((job, n) => {
    const start = performance.now();
    job();
    best[n] = Math.min(best[n]!, performance.now() - start);
  });
  return best[0]! / best[1]!;
}

describe('against brute force', () => {
  it.each([1, 2, 3, 4, 5, 6])('agrees on random data, seed %i', seed => {
    const workouts = randomWorkouts(seed, 80, 3, 4);
    const { lifts } = engine.buildCoast(workouts);
    expect(lifts).toHaveLength(3);
    for (const lift of lifts) expectLiftMatchesBruteForce(lift, [-1, 5, 20, 41, 42, 60, 200].map(at));
    expectReportsMatchBruteForce(workouts);
  });

  it('builds 700 workouts about as fast as it copies them', () => {
    expect(timesACopy(randomWorkouts(9, 700, 6, 4))).toBeLessThan(2);
  });
});

/** A private export outside the project. Failures must not be copied anywhere public. */
const exportFile = join(tmpdir(), 'claude', 's', '656565101717', 'scratchpad', 'private', 'sets.json');

interface ExportRow { title: string; start: string; end: string; exercise: string; i: number; type: SetType; kg: number | null; reps: number | null; km: number | null; sec: number | null; rpe: number | null }

function loadExport(): Workout[] {
  const rows: ExportRow[] = JSON.parse(readFileSync(exportFile, 'utf8'));
  const iso = (date: string) => new Date(date.replace(',', '')).toISOString();
  const workouts = new Map<string, Workout>();
  for (const { title, start, end, exercise: name, i, ...values } of rows) {
    const id = `${start}|${title}`;
    if (!workouts.has(id)) workouts.set(id, { id, title, start: iso(start), end: iso(end), exercises: [] });
    const { exercises } = workouts.get(id)!;
    if (i === 0 || exercises.at(-1)?.title !== name) exercises.push({ title: name, templateId: null, sets: [] });
    exercises.at(-1)!.sets.push({ index: i, ...values });
  }
  return [...workouts.values()];
}

describe.skipIf(!existsSync(exportFile))('against a real export', () => {
  it('agrees with brute force and stays fast', () => {
    const workouts = loadExport();
    expect(workouts.length).toBeGreaterThan(500);
    const coast = engine.buildCoast(workouts);
    expect(timesACopy(workouts)).toBeLessThan(2);

    const mappable = workouts.flatMap(w => w.exercises).flatMap(e => e.sets)
      .filter(s => s.type !== 'warmup' && (s.kg ?? 0) > 0 && (s.reps ?? 0) >= 1);
    expect(coast.lifts.reduce((n, l) => n + l.marks.length, 0)).toBe(mappable.length);
    for (const lift of coast.lifts) {
      expectLiftMatchesBruteForce(lift, [0.25, 0.5, 0.75, 1].map(f => coast.firstT + f * (coast.lastT - coast.firstT)));
    }
    expectReportsMatchBruteForce(workouts);
  }, 30_000);
});
