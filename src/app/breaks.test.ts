import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW, lifterNames, lifters } from '../../tests/fixtures/lifters';
import type { Lift, Workout } from '../types';
import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { backAfterBreak, backWords, daysAway, returnWords } from './breaks';
import { date, dayOf, endOfDay, isoDay } from './format';
import { justPast, liftNow, stateWords } from './words';

const DAY = 86_400_000;
const T0 = new Date(2026, 0, 1, 12).getTime();
const at = (day: number) => T0 + day * DAY;
const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const histories: [string, Workout[]][] = [['the sample', sample], ...lifterNames.map((n): [string, Workout[]] => [n, lifters[n]()])];

/** Each entry is a day and the sets of one lift, as [kg, reps]. A set without a weight has null for it. */
type Log = [day: number, ...sets: [number | null, number][]][];
const workoutsOf = (log: Log, title = 'Press'): Workout[] => log.map(([day, ...sets], i) => ({
  id: `${title}-${String(i).padStart(3, '0')}`, title: 'A', start: new Date(at(day)).toISOString(), end: new Date(at(day)).toISOString(),
  exercises: [{ title, templateId: null, sets: sets.map(([kg, reps], index) => ({ index, type: 'normal', kg, reps, km: null, sec: null, rpe: null })) }],
}));
const liftOf = (log: Log): Lift => engine.buildCoast(workoutsOf(log)).lifts[0]!;

describe('just past the mark', () => {
  const listed = (log: Log) => justPast(liftOf(log), 'kg').map(s => plain(s.title));
  const before: Log = [[0, [50, 15]], [3, [55, 14]]];

  it('is empty after one light session back, where sets from before the break were once used', () => {
    const log: Log = [...before, [146, [30, 8]]];
    expect(engine.dryGround(liftOf(log)).map(({ kg, reps }) => [kg, reps])).toEqual([[50, 16], [55, 15], [30, 16]]);
    expect(listed(log)).toEqual([]);
  });

  it('fills again after three days back near the edge', () => {
    expect(listed([...before, [146, [30, 8]], [149, [45, 14]], [152, [50, 13]], [155, [50, 14]]])).toEqual(['50 kg × 16', '45 kg × 16', '55 kg × 15', '30 kg × 16']);
  });

  it('is unchanged for the lifts of the sample that are trained now', () => {
    const { lifts } = engine.buildCoast(sample);
    const named = (title: string) => justPast(lifts.find(l => l.title === title)!, 'kg').map(s => plain(s.title));
    expect(named('Lat Pulldown (Cable)')).toEqual(['50 kg × 16', '55 kg × 16']);
    expect(named('Triceps Rope Pushdown')).toEqual(['40 kg × 21', '35 kg × 21']);
  });

  it('goes by the last two sessions of somebody who trains a lift every 14 days', () => {
    // The window is 28 days, and a set from exactly 28 days ago has just left it, on the map as here.
    const log: Log = [[0, [40, 20]], [14, [40, 20]], [28, [60, 8]], [42, [60, 9]]];
    expect(insights.tideWindow(liftOf(log), at(42))).toBe(28);
    expect(listed(log)).toEqual(['60 kg × 10']);
    expect(listed([...log, [56, [50, 9]]])).toEqual(['60 kg × 10', '50 kg × 10']);
  });

  it('counts back from the end of the day, as the map does', () => {
    const [first, ...later] = workoutsOf([[0, [60, 8], [60, 7]], [7, [30, 5]], [14, [30, 5]]]);
    const at18 = new Date(at(0) + 6 * 3_600_000).toISOString();
    const lift = engine.buildCoast([{ ...first!, start: at18, end: at18 }, ...later]).lifts[0]!;
    expect(engine.tideAt(lift, endOfDay(lift.lastT), insights.tideWindow(lift, lift.lastT))).toEqual([{ kg: 30, reps: 5 }]);
    expect(justPast(lift, 'kg')).toEqual([]);
  });

  it('offers no weight that only a possible typo used, until that set is judged right', () => {
    const lift = engine.buildCoast(lifters.typos()).lifts.find(l => l.title.startsWith('Leg Curl'))!;
    expect(lift.suspects.map(m => m.kg)).toEqual([400]);
    const kgs = (l: Lift) => justPast(l, 'kg', 1000).map(s => s.spot.kg);
    expect(kgs(lift)).not.toContain(400);
    expect(kgs(lift).length).toBeGreaterThan(0);
    expect(kgs({ ...lift, suspects: [] })).toContain(400);
  });

  it.each(histories)('%s: lists exactly what lies near a set that is recent on the map', (_, workouts) => {
    for (const lift of engine.buildCoast(workouts).lifts) {
      const since = endOfDay(lift.lastT) - insights.tideWindow(lift, lift.lastT) * DAY;
      const days = [...new Set(lift.marks.map(m => dayOf(m.t)))].slice(-3);
      const recent = lift.marks.filter(m => days.includes(dayOf(m.t)) && m.t > since);
      const column = (kg: number) => lift.weights.filter(w => w <= kg).length;
      const sure = lift.marks.filter(m => !lift.suspects.includes(m));
      const expected = lift.weights.filter((kg, i) => {
        if (!sure.some(m => m.kg >= kg && m.kg < (lift.weights[i + 1] ?? Infinity))) return false;
        const reps = Math.floor(Math.max(...lift.marks.filter(m => m.kg + 0.05 >= kg).map(m => m.reps))) + 1;
        return recent.some(m => Math.abs(column(m.kg) - column(kg)) <= 1 && Math.abs(m.reps - reps) <= 3);
      });
      expect(justPast(lift, 'kg', 1000).map(s => s.spot.kg).sort((a, b) => a - b), lift.title).toEqual(expected);
    }
  }, 60_000);
});

describe('the first session after a break', () => {
  const startsOf = (workouts: Workout[]) => insights.sessionIds(workouts).reverse().map(id => Date.parse(workouts.findLast(w => w.id === id)!.start));

  it('says how long it had been in the sample, once', () => {
    const starts = startsOf(sample);
    const gaps = insights.breaks(sample, starts.at(-1)!);
    const i = starts.findIndex(t => isoDay(t) === '2025-12-01');
    const say = (n: number) => plain(returnWords(gaps, starts[n]!, starts[n - 1] ?? null));
    expect(say(i)).toBe('First session logged after 45 days');
    expect(say(i + 1)).toBe('');
    expect(say(0)).toBe('');
  });

  it('starts at 14 days', () => {
    const say = (days: number) => plain(returnWords(insights.breaks(workoutsOf([[0, [50, 8]], [days, [50, 8]]]), at(days)), at(days), at(0)));
    expect(say(13)).toBe('');
    expect(say(14)).toBe('First session logged after 14 days');
  });

  it('is only one of two sessions on the day of return, also when both have the same time', () => {
    const later = at(40) + 3_600_000;
    const gaps = insights.breaks(workoutsOf([[0, [50, 8]], [40, [50, 8]], [40 + 1 / 24, [50, 8]]]), later);
    expect(daysAway(gaps, at(40), at(0))).toBe(40);
    expect(daysAway(gaps, later, at(40))).toBeNull();
    expect(daysAway(gaps, at(40), at(40))).toBeNull();
  });

  it('does not count a break that goes on', () => {
    expect(daysAway(insights.breaks(workoutsOf([[0, [50, 8]]]), at(40)), at(40), at(0))).toBeNull();
  });

  it.each(histories)('%s: agrees with the calendar for every session', (_, workouts) => {
    const gaps = insights.breaks(workouts, FIXTURE_NOW);
    startsOf(workouts).forEach((t, i, starts) => {
      const previous = starts[i - 1] ?? null;
      const days = previous === null ? 0 : dayOf(t) - dayOf(previous);
      expect(daysAway(gaps, t, previous)).toBe(days >= 14 ? days : null);
    });
  });
});

describe('a lift after a break', () => {
  const LINE = 'The high-water mark stayed where it was.';
  const log: Log = [[0, [50, 10]], [3, [50, 10]], [43, [40, 8]], [46, [40, 8]], [75, [40, 8]]];
  const say = (lift: Lift, workouts: Workout[], day: number) => plain(backWords(lift, insights.breaks(workouts, at(100)), endOfDay(at(day))));
  const press = (changed: Log = log) => { const workouts = workoutsOf(changed); return (day: number) => say(engine.buildCoast(workouts).lifts[0]!, workouts, day); };

  it('says so from the first day back until 28 days later', () => {
    const on = press([[0, [50, 10]], [3, [50, 10]], [43, [40, 8]], [50, [40, 8]], [57, [40, 8]], [64, [40, 8]], [71, [40, 8]], [72, [40, 8]]]);
    const line = `Back on ${plain(date(at(43)))} after a 40-day break in training. ${LINE}`;
    expect(on(2)).toBe('');
    expect(on(20)).toBe('');
    expect(on(42)).toBe('');
    for (const day of [43, 44, 60, 71]) expect(on(day), String(day)).toBe(line);
    expect(on(72)).toBe('');
  });

  it('stops as soon as the mark moves, also on the first day back', () => {
    const on = press([[0, [50, 10]], [43, [40, 8]], [46, [50, 11]]]);
    expect(on(45)).toContain(LINE);
    expect(on(46)).toBe('');
    expect(press([[0, [50, 10]], [43, [50, 11]]])(43)).toBe('');
  });

  it('is not said of a lift that was first logged after the break', () => {
    const workouts = [...workoutsOf([[0, [50, 10]], [43, [40, 8]]]), ...workoutsOf([[43, [20, 10]], [46, [20, 8]]], 'Curl')];
    const curl = engine.buildCoast(workouts).lifts.find(l => l.title === 'Curl')!;
    for (const day of [43, 46, 50]) expect(say(curl, workouts, day)).toBe('');
  });

  it('says when the break ended if the lift came back later', () => {
    const workouts = [...workoutsOf([[0, [50, 10]], [53, [40, 8]]]), ...workoutsOf([[0, [20, 10]], [43, [20, 8]]], 'Curl')];
    const lift = engine.buildCoast(workouts).lifts.find(l => l.title === 'Press')!;
    expect(say(lift, workouts, 43)).toBe('');
    expect(say(lift, workouts, 53)).toBe(`This lift was back on ${plain(date(at(53)))}, after a 43-day break in training that ended on ${plain(date(at(43)))}. ${LINE}`);
  });

  it('does not blame a break for a lift that came back more than 14 days after training did', () => {
    const lifted = (day: number) => {
      const workouts = [...workoutsOf([[0, [50, 10]], [day, [40, 8]]]), ...workoutsOf([[0, [20, 10]], [43, [20, 8]], [52, [20, 8]], [61, [20, 8]]], 'Curl')];
      return say(engine.buildCoast(workouts).lifts.find(l => l.title === 'Press')!, workouts, day);
    };
    expect(lifted(57)).toContain('This lift was back on');
    expect(lifted(58)).toBe('');
    // Away for 365 days, of which the break of 45 days had ended 86 days before.
    const coast = engine.buildCoast(sample);
    const reverse = coast.lifts.find(l => l.title === 'Reverse Grip Lat Pulldown (Cable)')!;
    expect(reverse.marks.some(m => isoDay(m.t) === '2026-02-25')).toBe(true);
    expect(backWords(reverse, insights.breaks(sample, coast.lastT), endOfDay(new Date('2026-02-25T12:00').getTime()))).toBe('');
  });

  it('counts a return without a weight', () => {
    const on = press([[0, [10, 5]], [43, [null, 8]], [50, [10, 4]]]);
    for (const day of [43, 50]) expect(on(day)).toMatch(new RegExp(`^Back on ${plain(date(at(43)))} `));
  });

  it('goes by the latest break that has ended', () => {
    const on = press([[0, [50, 10]], [20, [40, 8]], [40, [40, 8]]]);
    expect(on(20)).toContain(plain(date(at(20))));
    expect(on(39)).toContain(plain(date(at(20))));
    expect(on(40)).toMatch(new RegExp(`^Back on ${plain(date(at(40)))} after a 20-day break`));
  });

  it('is right for the sample after its break of 45 days', () => {
    const coast = engine.buildCoast(sample);
    const gaps = insights.breaks(sample, coast.lastT);
    const on = (title: string, day: string) => plain(backWords(coast.lifts.find(l => l.title === title)!, gaps, endOfDay(new Date(`${day}T12:00`).getTime())));
    const line = `Back on 1 Dec 2025 after a 45-day break in training. ${LINE}`;
    expect(on('Lateral Raise (Dumbbell)', '2025-11-30')).toBe('');
    expect(on('Lateral Raise (Dumbbell)', '2025-12-01')).toBe(line);
    expect(on('Lat Pulldown (Cable)', '2025-12-01')).toBe('');
    expect(on('Lat Pulldown (Cable)', '2025-12-02')).toBe(`This lift was back on 2 Dec 2025, after a 45-day break in training that ended on 1 Dec 2025. ${LINE}`);
    expect(on('Single Arm Triceps Pushdown (Cable)', '2025-12-20')).toBe('');
  });

  it.each(histories)('%s: holds on every day after a break', (_, workouts) => {
    const coast = engine.buildCoast(workouts);
    const gaps = insights.breaks(workouts, coast.lastT);
    for (const { from, to } of gaps) for (const lift of coast.lifts) {
      const done = [...lift.marks.map(m => m.t), ...lift.bare].filter(t => t >= to);
      if (done.length === 0) continue;
      const first = Math.min(...done);
      for (let n = -1; n <= 30; n++) {
        const t = endOfDay(first, n);
        if (gaps.some(g => g.to > to && g.to <= t)) break;
        const marks = (until: number) => JSON.stringify(engine.edgeAt(lift, until));
        const shown = n >= 0 && n <= 28 && dayOf(first) - dayOf(to) <= 14 && lift.marks[0]!.t <= from && marks(first - 1) === marks(t);
        expect(backAfterBreak(lift, gaps, t)?.t ?? null, `${lift.title} ${isoDay(t)}`).toBe(shown ? first : null);
      }
    }
  });

  it('says only once that the mark stayed, also when the lift rests again', () => {
    const workouts = workoutsOf([[0, [50, 10]], [3, [50, 10]], [6, [50, 10]], [9, [50, 10]], [49, [40, 8]]]);
    const coast = engine.buildCoast(workouts);
    const lift = coast.lifts[0]!;
    const t = endOfDay(at(70));
    const back = backWords(lift, insights.breaks(workouts, t), t);
    const now = liftNow(lift, coast, t);
    expect(back).toContain(LINE);
    expect(now.covered).toBe(0);
    const [first, ...others] = stateWords(now, lift, t, t, 'kg', back);
    expect(first).toBe(back);
    expect(others.join(' ')).toContain('so there is no blue.');
    expect(others.join(' ')).not.toMatch(/stay/);
    expect(stateWords(now, lift, t, t, 'kg').join(' ')).toContain('The line stays where it was.');
  });

  it('uses none of the words that judge', () => {
    const lift = liftOf(log);
    const gaps = insights.breaks(workoutsOf(log), at(75));
    expect(`${backWords(lift, gaps, at(43))} ${returnWords(gaps, at(43), at(3))}`).not.toMatch(/recover|lost|strength|comeback|you|stopped/i);
  });
});
