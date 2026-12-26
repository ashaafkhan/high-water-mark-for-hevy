import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW, lifterNames, lifters } from '../../tests/fixtures/lifters';
import { engine } from '../engine';
import type { Coast, Corner, Lift, LiftSet, Mark, Workout, WorkoutExercise } from '../types';
import { insights } from './index';
import type { Lead } from './types';

const DAY = 86_400_000;
const T0 = new Date(2026, 0, 1, 12).getTime();
const at = (day: number) => T0 + day * DAY;
const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const sampleCoast = engine.buildCoast(sample);

const set = (kg: number | null, reps: number | null, extra: Partial<LiftSet> = {}): LiftSet =>
  ({ index: 0, type: 'normal', kg, reps, km: null, sec: null, rpe: null, ...extra });
const exercise = (title: string, ...sets: [number, number][]): WorkoutExercise =>
  ({ title, templateId: null, sets: sets.map(([kg, reps], index) => set(kg, reps, { index })) });
const workout = (id: string, t: number, ...exercises: WorkoutExercise[]): Workout =>
  ({ id, title: id, start: new Date(t).toISOString(), end: new Date(t + 3_600_000).toISOString(), exercises });
/** One Bench session of 50 kg x 5 on each of the given days. */
const benchOn = (...days: number[]) => days.map(d => workout(`b${d}`, at(d), exercise('Bench', [50, 5])));
const liftOf = (coast: Coast, title: string): Lift => coast.lifts.find(l => l.title === title)!;
const bench = (workouts: Workout[]) => liftOf(engine.buildCoast(workouts), 'Bench');
const leadOf = (workouts: Workout[], id: string): Lead => {
  const coast = engine.buildCoast(workouts);
  return insights.lead(engine.sessionReport(coast, workouts, id)!, coast);
};

// ---------- Plain restatements of the rules, sharing no code with the module ----------

/** Local calendar day, by text. */
const dayText = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const daysApart = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const distinctDays = (times: number[]) => [...new Set(times.map(dayText))].sort();

function slowWindow(lift: Lift, t: number): number {
  const days = distinctDays(lift.marks.filter(m => m.t <= t).map(m => m.t));
  const gaps = days.slice(1).map((d, i) => daysApart(days[i]!, d)).sort((a, b) => a - b);
  if (gaps.length === 0) return 28;
  const mid = gaps.length / 2;
  const median = gaps.length % 2 ? gaps[Math.floor(mid)]! : (gaps[mid - 1]! + gaps[mid]!) / 2;
  return Math.min(28, Math.max(14, 2 * median));
}

/** Walks every cell of the lift's grid and asks the engine about each. */
function slowCount(edge: Corner[], lift: Lift): number {
  const top = Math.max(...lift.marks.map(m => m.reps));
  let count = 0;
  for (const kg of lift.weights) for (let reps = 1; reps <= top; reps++) if (engine.isReached(edge, kg, reps)) count++;
  return count;
}
const slowCoverage = (lift: Lift, t: number) => ({
  covered: slowCount(engine.tideAt(lift, t, slowWindow(lift, t)), lift),
  reached: slowCount(engine.edgeAt(lift, t), lift),
});

function slowState(lift: Lift, workouts: Workout[], t: number): string {
  const days = distinctDays(lift.marks.filter(m => m.t <= t).map(m => m.t));
  if (days.length === 0) return 'charting';
  // A lift done without a weight is still done.
  const bare = workouts.filter(w => w.exercises.some(e => (e.templateId ?? e.title) === (lift.key.startsWith('title:') ? lift.title : lift.key)
    && e.sets.some(s => s.type !== 'warmup' && !s.kg && s.reps))).map(w => Date.parse(w.start)).filter(s => s <= t);
  const last = [...days, ...distinctDays(bare)].sort().at(-1)!;
  const training = distinctDays(workouts.map(w => Date.parse(w.start)).filter(s => s <= t)).filter(d => d >= last);
  const trained = training.slice(1).reduce((sum, d, i) => sum + Math.min(14, daysApart(training[i]!, d)), 0);
  if (trained >= 60) return 'retired';
  if (days.length < 3) return 'charting';
  return engine.tideAt(lift, t, slowWindow(lift, t)).length > 0 ? 'active' : 'resting';
}

const times = (from: number, to: number, n: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

const cast: [string, Workout[]][] = [...lifterNames.map((n): [string, Workout[]] => [n, lifters[n]()]), ['the sample', sample]];

describe('against brute force', () => {
  it.each(cast)('%s: window and coverage', (_, workouts) => {
    const coast = engine.buildCoast(workouts);
    for (const lift of coast.lifts.filter((__, i) => i % Math.ceil(coast.lifts.length / 12) === 0)) {
      const some = lift.marks.filter((__, i) => i % Math.ceil(lift.marks.length / 8) === 0).map(m => m.t);
      const edges = [lift.firstT - 1, lift.lastT, ...some, ...some.map(t => t + 14 * DAY), ...some.map(t => t + 28 * DAY - 1)];
      for (const t of [...edges, ...times(lift.firstT, lift.lastT + 40 * DAY, 8)]) {
        expect(insights.tideWindow(lift, t)).toBe(slowWindow(lift, t));
        expect(insights.coverage(lift, t)).toEqual(slowCoverage(lift, t));
      }
    }
  });

  it.each(cast.filter(([, workouts]) => workouts.length > 0))('%s: states', (_, workouts) => {
    const coast = engine.buildCoast(workouts);
    const lifts = coast.lifts.filter((__, i) => i % Math.ceil(coast.lifts.length / 20) === 0);
    for (const t of times(coast.firstT, coast.lastT + 70 * DAY, 15)) {
      for (const lift of lifts) expect(insights.liftState(lift, coast, t)).toBe(slowState(lift, workouts, t));
    }
  });
});

describe('tideWindow', () => {
  it('is twice the usual gap, held between 14 and 28 days', () => {
    expect(insights.tideWindow(bench(benchOn(0, 2, 4, 6)), at(6))).toBe(14);
    expect(insights.tideWindow(bench(benchOn(0, 10, 20)), at(20))).toBe(20);
    expect(insights.tideWindow(bench(benchOn(0, 30, 60)), at(60))).toBe(28);
  });
  it('uses the middle gap, so a long break does not stretch it', () => {
    expect(insights.tideWindow(bench(benchOn(0, 8, 16, 200)), at(200))).toBe(16);
  });
  it('averages the two middle gaps, without rounding', () => {
    expect(insights.tideWindow(bench(benchOn(0, 8, 17)), at(17))).toBe(17);
  });
  it('only knows what had happened by then', () => {
    const lift = bench(benchOn(0, 10, 12, 14, 16));
    expect(insights.tideWindow(lift, at(-1))).toBe(28);
    expect(insights.tideWindow(lift, at(9))).toBe(28);
    expect(insights.tideWindow(lift, at(10))).toBe(20);
    expect(insights.tideWindow(lift, at(16))).toBe(14);
  });
  it('counts two sessions in one day as one training day', () => {
    const twice = [...benchOn(0, 10), workout('again', at(10) + 3 * 3_600_000, exercise('Bench', [50, 5]))];
    expect(insights.tideWindow(bench(twice), at(11))).toBe(20);
  });
});

describe('coverage', () => {
  it('counts weight and rep combinations', () => {
    // 40 and 50 kg columns. 40 x 8 gives 8, 50 x 5 gives 5.
    const lift = bench([workout('a', at(0), exercise('Bench', [40, 8], [50, 5])), workout('b', at(40), exercise('Bench', [40, 6]))]);
    expect(insights.coverage(lift, at(-1))).toEqual({ covered: 0, reached: 0 });
    expect(insights.coverage(lift, at(0))).toEqual({ covered: 13, reached: 13 });
    expect(insights.coverage(lift, at(28))).toEqual({ covered: 0, reached: 13 });
    expect(insights.coverage(lift, at(40))).toEqual({ covered: 6, reached: 13 });
  });
  it('treats near-equal weights as one', () => {
    const lift = bench([workout('a', at(0), exercise('Bench', [61.23, 5], [61.235, 8]))]);
    expect(insights.coverage(lift, at(0))).toEqual({ covered: 8, reached: 8 });
  });
  it('gives the same answer in any order of asking, and never covers more than was reached', () => {
    const lift = sampleCoast.lifts[0]!;
    const ts = times(sampleCoast.firstT, sampleCoast.lastT, 200);
    const forwards = ts.map(t => insights.coverage(lift, t));
    expect([...ts].reverse().map(t => insights.coverage(lift, t)).reverse()).toEqual(forwards);
    for (const [i, { covered, reached }] of forwards.entries()) {
      expect(covered).toBeLessThanOrEqual(reached);
      if (i) expect(reached).toBeGreaterThanOrEqual(forwards[i - 1]!.reached);
    }
  });
});

describe('liftState', () => {
  const row = (d: number) => workout(`r${d}`, at(d), exercise('Row', [40, 8]));
  const every = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

  it('goes from charting to active, resting and retired', () => {
    const coast = engine.buildCoast([...benchOn(0, 3, 6), ...every(0, 90, 3).map(row)]);
    const state = (d: number) => insights.liftState(liftOf(coast, 'Bench'), coast, at(d));
    expect([-1, 3, 6, 19, 20, 65, 66, 90].map(state)).toEqual(
      ['charting', 'charting', 'active', 'active', 'resting', 'resting', 'retired', 'retired']);
  });
  it('does not retire anything because the lifter stopped', () => {
    const coast = engine.buildCoast(benchOn(0, 3, 6));
    expect(insights.liftState(liftOf(coast, 'Bench'), coast, at(400))).toBe('resting');
  });
  it('does not retire a lift on the first sessions back from a long break', () => {
    const coast = engine.buildCoast([...benchOn(0, 3, 6), row(7), ...every(200, 260, 3).map(row)]);
    const state = (d: number) => insights.liftState(liftOf(coast, 'Bench'), coast, at(d));
    // 1 day before the break, 14 at most for the break, so 45 more days of training are needed.
    expect([200, 244, 245, 260].map(state)).toEqual(['resting', 'resting', 'retired', 'retired']);
  });
  it('still retires for someone who only ever trains every 20 days', () => {
    const coast = engine.buildCoast([...benchOn(0, 20, 40), ...every(60, 200, 20).map(row)]);
    expect(insights.liftState(liftOf(coast, 'Bench'), coast, at(200))).toBe('retired');
  });
  it('counts training with nothing on a map', () => {
    const run = (d: number) => workout(`run${d}`, at(d), { title: 'Treadmill', templateId: null, sets: [set(null, null, { km: 5, sec: 1500 })] });
    const coast = engine.buildCoast([...benchOn(0, 3, 6), ...every(8, 90, 2).map(run)]);
    expect([64, 66, 90].map(d => insights.liftState(liftOf(coast, 'Bench'), coast, at(d)))).toEqual(['resting', 'retired', 'retired']);
  });
  it('does not retire a lift that is still done without a weight', () => {
    const bare = (d: number) => workout(`p${d}`, at(d), { title: 'Pull Up', templateId: null, sets: [set(null, 8), set(0, 7)] });
    const coast = engine.buildCoast([workout('w0', at(0), exercise('Pull Up', [10, 5])), workout('w3', at(3), exercise('Pull Up', [10, 5])), workout('w6', at(6), exercise('Pull Up', [10, 5])), ...every(9, 60, 3).map(bare), ...every(63, 180, 3).map(row)]);
    const lift = liftOf(coast, 'Pull Up');
    expect(lift.bare).toHaveLength(18);
    expect([5, 6, 100, 119, 120].map(d => insights.liftState(lift, coast, at(d)))).toEqual(['charting', 'active', 'resting', 'resting', 'retired']);
    expect(insights.lastDone(lift, at(100))).toBe(at(60));
    expect(insights.lastDone(lift, at(7))).toBe(at(6));
    expect(insights.lastDone(lift, at(-1))).toBeNull();
  });
  it('retires a lift tried once long ago', () => {
    const coast = engine.buildCoast([...benchOn(0), ...every(0, 90, 3).map(row)]);
    expect(insights.liftState(liftOf(coast, 'Bench'), coast, at(30))).toBe('charting');
    expect(insights.liftState(liftOf(coast, 'Bench'), coast, at(90))).toBe('retired');
  });
  it('agrees with the picture: active means some tide, resting and retired mean none', () => {
    for (const t of times(sampleCoast.firstT, sampleCoast.lastT + 30 * DAY, 60)) {
      for (const lift of sampleCoast.lifts) {
        const state = insights.liftState(lift, sampleCoast, t);
        const { covered } = insights.coverage(lift, t);
        if (state === 'active') expect(covered).toBeGreaterThan(0);
        if (state === 'resting' || state === 'retired') expect(covered).toBe(0);
      }
    }
  });
});

describe('breaks', () => {
  it('starts at 14 days', () => {
    expect(insights.breaks(benchOn(0, 13, 27), at(27))).toEqual([{ from: at(13), to: at(27), days: 14, ongoing: false }]);
  });
  it('reports a break that has not ended', () => {
    expect(insights.breaks(benchOn(0), at(13))).toEqual([]);
    expect(insights.breaks(benchOn(0), at(20))).toEqual([{ from: at(0), to: at(20), days: 20, ongoing: true }]);
  });
  it('knows nothing after now, and nothing before the first workout', () => {
    expect(insights.breaks([], at(0))).toEqual([]);
    expect(insights.breaks(benchOn(10), at(0))).toEqual([]);
    expect(insights.breaks(benchOn(0, 40), at(20))).toEqual([{ from: at(0), to: at(20), days: 20, ongoing: true }]);
  });
  it('counts calendar days, not hours, and skips unreadable dates', () => {
    const late = workout('late', new Date(2026, 0, 1, 23).getTime());
    const early = workout('early', new Date(2026, 0, 15, 6).getTime());
    expect(insights.breaks([early, late, { ...late, id: 'x', start: 'soon' }], Date.parse(early.start))[0]?.days).toBe(14);
  });
  it('finds the one break in the lifter who took six months off', () => {
    expect(insights.breaks(lifters.sixMonthBreak(), FIXTURE_NOW).map(b => b.days)).toEqual([183]);
    expect(insights.breaks(lifters.shuffledOrder(), FIXTURE_NOW)).toEqual([]);
  });
  it('finds the breaks in the sample that a plain read of its dates finds', () => {
    // The sample's dates carry no time zone, so their first ten characters are the local day.
    const days = [...new Set(sample.map(w => w.start.slice(0, 10)))].sort();
    const slow = days.slice(1).map((d, i) => ({ from: days[i]!, to: d, days: daysApart(days[i]!, d) })).filter(b => b.days >= 14);
    const found = insights.breaks(sample, sampleCoast.lastT);
    expect(found.map(b => ({ from: dayText(b.from), to: dayText(b.to), days: b.days }))).toEqual(slow);
    expect(found.every(b => !b.ongoing)).toBe(true);
  });
});

describe('tideLine', () => {
  const lifts = sampleCoast.lifts;
  const { firstT, lastT } = sampleCoast;

  it('sums coverage over the lifts at every point, in time order', () => {
    const line = insights.tideLine(lifts, firstT, lastT, 40);
    for (const [i, { t, ...sum }] of line.entries()) {
      if (i) expect(t).toBeGreaterThan(line[i - 1]!.t);
      const each = lifts.map(l => insights.coverage(l, t));
      expect(sum).toEqual({ covered: each.reduce((n, c) => n + c.covered, 0), reached: each.reduce((n, c) => n + c.reached, 0) });
    }
    expect([line[0]!.t, line.at(-1)!.t]).toEqual([firstT, lastT]);
  });
  it('holds both sides of every break', () => {
    const on = new Set(insights.tideLine(lifts, firstT, lastT, 5).map(p => p.t));
    for (const b of insights.breaks(sample, lastT)) expect([b.from, b.to - 1, b.to].every(t => on.has(t))).toBe(true);
  });
  it('stays down until the day training resumes', () => {
    const line = insights.tideLine([bench(benchOn(0, 3, 6, 60))], at(0), at(60), 3);
    expect(line.map(p => [(p.t - T0) / DAY, p.covered])).toEqual([[0, 5], [6, 5], [20 - 1 / DAY, 5], [20, 0], [30, 0], [60 - 1 / DAY, 0], [60, 5]]);
  });
  it('is right at any moment between its points, not only on them', () => {
    const line = insights.tideLine(lifts, firstT, lastT, 10);
    for (const t of times(firstT, lastT, 97)) {
      const { covered, reached } = line.findLast(p => p.t <= t)!;
      const each = lifts.map(l => insights.coverage(l, t));
      expect([covered, reached]).toEqual([each.reduce((n, c) => n + c.covered, 0), each.reduce((n, c) => n + c.reached, 0)]);
    }
  });
  it('copes with odd requests', () => {
    expect(insights.tideLine([], at(0), at(9), 2)).toEqual([{ t: at(0), covered: 0, reached: 0 }, { t: at(9), covered: 0, reached: 0 }]);
    expect(insights.tideLine([], at(9), at(0), 5)).toEqual([]);
    expect(insights.tideLine([], NaN, at(0), 5)).toEqual([]);
    expect(insights.tideLine([], at(0), at(0), 5)).toHaveLength(1);
    expect(insights.tideLine([], at(0), at(1), 0)).toEqual([]);
    expect(insights.tideLine([], at(0), at(1), 1)).toEqual([{ t: at(1), covered: 0, reached: 0 }]);
  });
});

describe('lead', () => {
  const days = (...sessions: [number, number][][]) => sessions.map((sets, d) => workout(`w${d}`, at(d), exercise('Bench', ...sets)));

  /** 50 kg x 8 is new ground on day 3 and passed on day 4. The last session is on the given day. */
  const oldMark = (day: number, ...sets: [number, number][]) =>
    [...days([[50, 5]], [[50, 5]], [[50, 5]], [[50, 8]], [[50, 10]]), workout('now', at(day), exercise('Bench', ...sets))];

  it('leads with new ground and the edge it passed', () => {
    const lead = leadOf(days([[50, 5]], [[50, 5]], [[50, 6]], [[50, 6], [50, 10], [55, 3]]), 'w3');
    expect(lead).toMatchObject({ kind: 'new-ground', set: { kg: 50, reps: 10 }, previousEdge: [{ kg: 50, reps: 6 }], otherLifts: 0 });
  });
  it('names the most trained lift and counts the others', () => {
    const w = [0, 1, 2, 3, 4].map(d => workout(`w${d}`, at(d),
      ...(d > 0 ? [exercise('Row', [40, 5 + d])] : []), exercise('Bench', [50, 5 + d])));
    expect(leadOf(w, 'w4')).toMatchObject({ kind: 'new-ground', liftKey: 'title:bench', otherLifts: 1 });
  });
  it('does not lead with a likely typo when there is anything else to say', () => {
    const w = days([[50, 5]], [[50, 5]], [[50, 5]], [[500, 5], [50, 5]]);
    expect(leadOf(w, 'w3')).toMatchObject({ kind: 'matched', set: { kg: 50 }, firstDate: at(0) });
    expect(leadOf([...w.slice(0, 3), workout('w3', at(3), exercise('Bench', [500, 5]))], 'w3')).toMatchObject({ kind: 'new-ground', set: { kg: 500 } });
  });
  it('does not count a lift whose only new set is a likely typo', () => {
    const w = [0, 1, 2, 3].map(d => workout(`w${d}`, at(d), exercise('Bench', [50, 5 + d]), exercise('Press', [d === 3 ? 700 : 40, 8])));
    expect(leadOf(w, 'w3')).toMatchObject({ kind: 'new-ground', liftKey: 'title:bench', otherLifts: 0 });
  });
  it('leads with a slip far too light when the session has nothing else', () => {
    const w = [1, 3, 5, 7, 9].map(d => workout(`w${d}`, at(d), exercise('Press', d === 9 ? [7, 8] : [40, 10])));
    expect(leadOf(w, 'w9')).toMatchObject({ kind: 'matched', set: { kg: 7, reps: 8 }, firstDate: at(1), onMark: false, timesToday: 1 });
  });
  it('says when a set done today was once new ground, and how often it was done today', () => {
    const w = oldMark(70, [50, 8], [50, 8], [50, 7]);
    expect(leadOf(w, 'now')).toMatchObject({ kind: 'once-best', set: { kg: 50, reps: 8 }, date: at(3), timesToday: 2, lastMatched: at(4), easier: null });
  });
  it('calls an old mark new ground only from 60 days on', () => {
    expect(leadOf(oldMark(62, [50, 8]), 'now').kind).toBe('matched');
    expect(leadOf(oldMark(63, [50, 8]), 'now').kind).toBe('once-best');
  });
  it('does not call an old mark notable when it was matched lately', () => {
    const w = [...oldMark(70, [50, 8]), workout('lately', at(60), exercise('Bench', [50, 8]))];
    expect(leadOf(w, 'now')).toMatchObject({ kind: 'matched', onMark: false });
  });
  it('never features a set from the easier half of its lift that day', () => {
    expect(leadOf(oldMark(70, [50, 9], [50, 8], [50, 8]), 'now')).toMatchObject({ set: { reps: 9 } });
    // 40 x 12 was once new ground too, but it is the easy set of the day.
    const w = [...days([[50, 5]], [[50, 5]], [[50, 5]], [[40, 12]], [[40, 13], [60, 6]]), workout('now', at(80), exercise('Bench', [60, 5], [40, 12]))];
    expect(leadOf(w, 'now')).toMatchObject({ kind: 'matched', set: { kg: 60, reps: 5 } });
  });
  it('mentions effort only for the same set, rated both times, and lower today', () => {
    const rated = (then: number | null, now: number | null) => {
      const w = oldMark(70, [50, 8]);
      w[3]!.exercises[0]!.sets[0]!.rpe = then;
      w.at(-1)!.exercises[0]!.sets[0]!.rpe = now;
      return (leadOf(w, 'now') as { easier: unknown }).easier;
    };
    expect(rated(9, 7.5)).toEqual({ then: 9, now: 7.5, date: at(3) });
    for (const [then, now] of [[8, 8], [8, 9], [null, 8], [9, null]] as const) expect(rated(then, now)).toBeNull();
  });
  it('leaves effort out when any set of the same weight and reps was no easier', () => {
    const rated = (then: (number | null)[], now: (number | null)[]) => {
      const w = oldMark(70, [50, 8], [50, 8]);
      w[3]!.exercises[0]!.sets = then.map((rpe, index) => set(50, 8, { rpe, index }));
      w.at(-1)!.exercises[0]!.sets = now.map((rpe, index) => set(50, 8, { rpe, index }));
      return (leadOf(w, 'now') as { easier: unknown }).easier;
    };
    expect(rated([9], [8.5, 9])).toBeNull();
    expect(rated([9], [8.5, null])).toBeNull();
    expect(rated([9, 8], [8])).toBeNull();
    expect(rated([9, 8.5], [7, 8])).toEqual({ then: 8.5, now: 8, date: at(3) });
  });
  it('names the hardest new set, and a normal one before a drop set', () => {
    const w = days([[85, 3], [60, 9]], [[85, 3]], [[85, 3]], [[85, 4], [85, 3], [65, 10], [62.5, 10]]);
    w[3]!.exercises[0]!.sets[2]!.type = 'dropset';
    expect(leadOf(w, 'w3')).toMatchObject({ kind: 'new-ground', set: { kg: 85, reps: 4 }, alsoNew: [{ kg: 65, reps: 10, type: 'dropset' }] });
    w[3]!.exercises[0]!.sets[0]!.reps = 3;
    w[3]!.exercises[0]!.sets.pop();
    expect(leadOf(w, 'w3')).toMatchObject({ kind: 'new-ground', set: { kg: 65, reps: 10, type: 'dropset' }, alsoNew: [] });
  });
  it('does not lead with a drop set when another lift did better', () => {
    const w = [0, 1, 2, 3, 4].map(d => workout(`w${d}`, at(d), exercise('Bench', [80, 5], [40, d === 4 ? 12 : 8]), ...(d > 0 ? [exercise('Row', [40, 5 + d])] : [])));
    w[4]!.exercises[0]!.sets[1]!.type = 'dropset';
    expect(leadOf(w, 'w4')).toMatchObject({ kind: 'new-ground', liftKey: 'title:row', otherLifts: 1 });
  });
  it('does not call a set from the charting days new ground', () => {
    const w = days([[50, 5]], [[50, 6]], [[50, 7]], [[50, 8]], [[50, 5]]);
    expect(leadOf(w, 'w4')).toMatchObject({ kind: 'matched', set: { kg: 50, reps: 5 }, firstDate: at(0) });
  });
  it('says when the mark was matched, and when it was first reached', () => {
    expect(leadOf(days([[50, 5]], [[50, 9]], [[50, 5]], [[50, 9], [50, 5]]), 'w3'))
      .toMatchObject({ kind: 'matched', set: { kg: 50, reps: 9 }, firstDate: at(1), onMark: true, timesToday: 1 });
  });
  it('counts down while charting', () => {
    const w = benchOn(0, 1, 2, 3);
    expect(['b0', 'b1', 'b2'].map(id => leadOf(w, id))).toEqual(
      [2, 1, 0].map((daysUntilMapped, i) => expect.objectContaining({
        kind: 'charting', liftKey: 'title:bench', daysUntilMapped, improved: false, previousEdge: i ? [{ kg: 50, reps: 5 }] : [],
      })));
    expect(leadOf(w, 'b3').kind).toBe('matched');
    const two = [workout('a', at(0), exercise('Bench', [50, 5]), exercise('Row', [40, 8]))];
    expect(leadOf(two, 'a')).toMatchObject({ kind: 'charting', liftKey: 'title:bench', set: { kg: 50, reps: 5 }, daysUntilMapped: 2 });
  });
  it('sees a gain on the second and third day without calling it new ground', () => {
    const w = days([[50, 6]], [[50, 6]], [[50, 7], [55, 1]]);
    expect(leadOf(w, 'w2')).toMatchObject({ kind: 'charting', set: { kg: 50, reps: 7 }, improved: true, previousEdge: [{ kg: 50, reps: 6 }] });
    // The lift that went up says more than the one trained more often.
    const two = [0, 1, 2].map(d => workout(`w${d}`, at(d), exercise('Bench', [50, 5]), ...(d > 0 ? [exercise('Row', [40, 5 + d])] : [])));
    expect(leadOf(two, 'w2')).toMatchObject({ liftKey: 'title:row', set: { kg: 40, reps: 7 }, improved: true, daysUntilMapped: 1 });
  });
  it('says so when nothing is mapped', () => {
    expect(leadOf([workout('a', at(0))], 'a')).toEqual({ kind: 'nothing-mapped' });
    const w = lifters.bodyweightOnly();
    expect(leadOf(w, w.at(-1)!.id)).toEqual({ kind: 'nothing-mapped' });
  });

  it.each(cast)('%s: every lead is true of the raw sets', (_, workouts) => {
    const coast = engine.buildCoast(workouts);
    const same = (a: Mark, b: Mark) => Math.abs(a.kg - b.kg) <= 0.05 && a.reps === b.reps;
    const reaches = (a: Mark, b: Mark) => a.kg + 0.05 >= b.kg && a.reps >= b.reps;
    for (const w of workouts.filter((__, i) => i % Math.ceil(workouts.length / 120) === 0)) {
      const report = engine.sessionReport(coast, workouts, w.id)!;
      const lead = insights.lead(report, coast);
      const statuses = report.lifts.map(l => l.status);
      if (lead.kind === 'nothing-mapped') { expect(statuses).toEqual([]); continue; }
      const lift = coast.lifts.find(l => l.key === lead.liftKey)!;
      const today = lift.marks.filter(m => m.workoutId === w.id);
      const before = lift.marks.filter(m => m.t < report.t);
      expect(today).toContain(lead.set);
      const load = (m: Mark) => m.kg * (1 + m.reps / 30);
      const sound = today.filter(m => !lift.suspects.includes(m)).map(load).sort((a, b) => a - b);
      if (lead.kind !== 'new-ground' && lead.kind !== 'charting') expect(load(lead.set)).toBeGreaterThanOrEqual(sound[sound.length >> 1]! - 0.2);
      const beaten = before.some(m => reaches(m, lead.set));
      if (lead.kind === 'charting') {
        expect(statuses.every(s => s === 'still-charting')).toBe(true);
        expect(lead.improved).toBe(before.length > 0 && !beaten);
        expect(lead.previousEdge).toEqual(engine.edgeAt(lift, report.t - 1));
        if (!lead.improved && sound.length > 0) expect(lead.set.kg).toBe(Math.max(...today.filter(m => !lift.suspects.includes(m)).map(m => m.kg)));
        continue;
      }
      if (lead.kind !== 'new-ground' && lead.easier) {
        const { then, now, date } = lead.easier;
        const ratings = (marks: Mark[]) => marks.filter(m => same(m, lead.set)).map(m => m.rpe);
        expect(ratings(today).every(rpe => rpe !== null && rpe <= now && rpe < then)).toBe(true);
        expect(ratings(lift.marks.filter(m => dayText(m.t) === dayText(date))).every(rpe => rpe === null || rpe >= then)).toBe(true);
        expect(lift.marks.find(m => reaches(m, lead.set))!.t).toBe(date);
      }
      if (lead.kind === 'new-ground') {
        expect(beaten).toBe(false);
        const fresh = today.filter(m => !before.some(b => reaches(b, m)));
        expect(fresh.every(m => [lead.set, ...lead.alsoNew].some(n => reaches(n, m)))).toBe(true);
        expect(lead.alsoNew.every(m => fresh.includes(m) && !reaches(lead.set, m))).toBe(true);
        const normal = fresh.filter(m => m.type !== 'dropset' && !lift.suspects.includes(m));
        if (normal.length > 0) expect(load(lead.set)).toBeGreaterThanOrEqual(Math.max(...normal.map(load)) - 0.2);
        const called = report.lifts.filter(l => l.status === 'new-ground').filter(({ key }) => {
          const { marks, suspects } = coast.lifts.find(l => l.key === key)!;
          const doubted = suspects.includes(lead.set);
          const earlier = marks.filter(m => m.t < report.t);
          return marks.some(m => m.workoutId === w.id && suspects.includes(m) === doubted && !earlier.some(b => reaches(b, m)));
        });
        expect(lead.otherLifts).toBe(called.length - 1);
        expect(lead.previousEdge).toEqual(engine.edgeAt(lift, report.t - 1));
      } else if (lead.kind === 'once-best') {
        expect(daysApart(dayText(lead.date), dayText(report.t))).toBeGreaterThanOrEqual(60);
        expect(lead.lastMatched).toBe(before.findLast(m => reaches(m, lead.set))!.t);
        expect(daysApart(dayText(lead.lastMatched), dayText(report.t))).toBeGreaterThanOrEqual(slowWindow(lift, report.t));
        expect(today.filter(m => same(m, lead.set))).toHaveLength(lead.timesToday);
        const then = lift.marks.filter(m => m.t < lead.date);
        expect(then.some(m => reaches(m, lead.set))).toBe(false);
        expect(distinctDays(then.map(m => m.t)).length).toBeGreaterThanOrEqual(3);
        expect(lift.marks.some(m => m.t === lead.date && same(m, lead.set))).toBe(true);
        expect(before.some(m => reaches(m, lead.set) && !same(m, lead.set))).toBe(true);
      } else {
        expect(beaten).toBe(true);
        expect(lead.firstDate).toBe(lift.marks.find(m => reaches(m, lead.set))!.t);
        expect(lead.onMark).toBe(!before.some(m => reaches(m, lead.set) && !reaches(lead.set, m)));
        expect(today.filter(m => same(m, lead.set))).toHaveLength(lead.timesToday);
      }
    }
  });
});

describe('latestNewGround', () => {
  it.each(cast)('%s: is the first session, newest first, that leads with new ground', (_, workouts) => {
    const coast = engine.buildCoast(workouts);
    const slow = insights.sessionIds(workouts).find(id => {
      const lead = insights.lead(engine.sessionReport(coast, workouts, id)!, coast);
      return lead.kind === 'new-ground' && !coast.lifts.some(l => l.suspects.includes(lead.set));
    });
    expect(insights.latestNewGround(workouts, coast)).toBe(slow ?? null);
  });
});

describe('atWeight', () => {
  it('gives the most reps, who got there first, and the lately count', () => {
    const lift = bench([workout('a', at(0), exercise('Bench', [40, 12], [50, 8])), workout('b', at(3), exercise('Bench', [50, 8])), workout('c', at(40), exercise('Bench', [40, 9]))]);
    expect(insights.atWeight(lift, 40, at(3))).toMatchObject({ most: 12, first: { t: at(0) }, lately: 12 });
    expect(insights.atWeight(lift, 40, at(40))).toMatchObject({ most: 12, lately: 9 });
    expect(insights.atWeight(lift, 50, at(40))).toMatchObject({ most: 8, first: { kg: 50, t: at(0) }, lately: null });
    expect(insights.atWeight(lift, 40, at(-1))).toBeNull();
  });
  it('agrees with the edge and the tide at every weight', () => {
    for (const lift of sampleCoast.lifts.slice(0, 10)) for (const t of times(lift.firstT, lift.lastT + 40 * DAY, 9)) for (const kg of lift.weights) {
      const most = (edge: Corner[]) => edge.find(c => c.kg >= kg)?.reps ?? null;
      const found = insights.atWeight(lift, kg, t);
      expect(found?.most ?? null).toBe(most(engine.edgeAt(lift, t)));
      expect(found?.lately ?? null).toBe(most(engine.tideAt(lift, t, insights.tideWindow(lift, t))));
      if (found) expect(found.first).toBe(engine.firstReached(lift, kg, found.most, t)!.mark);
    }
  });
});

describe('sessionIds', () => {
  it('puts the most recent first whatever the input order, once each', () => {
    const w = benchOn(0, 1, 2);
    expect(insights.sessionIds([w[1]!, w[2]!, w[0]!, w[1]!, { ...w[0]!, id: 'bad', start: '' }])).toEqual(['b2', 'b1', 'b0']);
    expect(insights.sessionIds([])).toEqual([]);
  });
  it('leaves the input alone', () => {
    const w = Object.freeze(lifters.shuffledOrder()) as Workout[];
    const ids = insights.sessionIds(w);
    const starts = ids.map(id => Date.parse(w.find(x => x.id === id)!.start));
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
  });
});

describe('speed', () => {
  it('answers 40 lifts per frame over a 600-workout history well inside a 16 ms frame', () => {
    const coast = engine.buildCoast(lifters.sixHundred());
    const lifts = Array.from({ length: 40 }, (_, i): Lift => ({ ...coast.lifts[i % coast.lifts.length]! }));
    for (const lift of lifts) insights.coverage(lift, coast.lastT);
    const frames = times(coast.firstT, coast.lastT, 600);
    const start = performance.now();
    for (const t of frames) for (const lift of lifts) insights.coverage(lift, t);
    const perFrame = (performance.now() - start) / frames.length;
    console.info(`coverage of 40 lifts: ${perFrame.toFixed(3)} ms per frame`);
    expect(perFrame).toBeLessThan(4);
  });
});
