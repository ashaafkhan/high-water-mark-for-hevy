import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, lifterNames, lifters } from '../../tests/fixtures/lifters';
import type { LiftSet, Workout } from '../types';
import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { Book } from './book';
import { SAMPLE_GROUND } from './pages';
import { latestGround } from './parts';
import { isQuiet, LEVEL_LINE, newGroundFact, QUIET_LINE, quietLine, quietSessions, quietWords, usualRecords, type QuietSessions } from './records';
import { leadWords } from './words';

const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ') ?? null;

/** For the slow loops over every session. The longest history is the 600 workouts of sixHundred over again. */
const MOST = ['sample' as const, ...lifterNames.filter(name => name !== 'fifteenHundred')];

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});
const sampleBook = () => new Book(sample, { sample: true, username: null, clock: 0 });
const ownBook = (workouts: Workout[]) => new Book(workouts, { sample: false, username: 'ann', clock: FIXTURE_NOW, syncedAt: FIXTURE_NOW });

type Pair = [kg: number, reps: number];
/** One lift, one session a day in January, named d1, d2 and so on. */
const log = (...days: Pair[][]): Workout[] => days.map((sets, i) => ({
  id: `d${i + 1}`, title: 'Legs', start: new Date(2026, 0, i + 1, 12).toISOString(), end: new Date(2026, 0, i + 1, 13).toISOString(),
  exercises: [{ title: 'Leg Press', templateId: null, sets: sets.map(([kg, reps], index): LiftSet => ({ index, type: 'normal', kg, reps, km: null, sec: null, rpe: null })) }],
}));
const EASY: Pair[][] = [[[20, 5]], [[20, 5]], [[20, 5]]];

function reportOf(book: Book, id: string) {
  const report = engine.sessionReport(book.coast, book.workouts, id)!;
  const lead = insights.lead(report, book.coast);
  const lift = lead.kind === 'nothing-mapped' ? null : book.lift(lead.liftKey);
  return { report, lead, line: lift && quietLine(lift, lead), detail: leadWords(lead, report, book.coast, { units: 'kg', clock: null }).detail.map(plain) };
}
/** The records of one set on the last day of a log. */
function recordsOf(days: Pair[][], [kg, reps]: Pair) {
  const book = ownBook(log(...days));
  return usualRecords(book.coast.lifts[0]!, { kg, reps }, `d${days.length}`);
}
/** Every row of a history where new ground was called, with its fact. */
const rowsOf = (book: Book, units: 'kg' | 'lb' = 'kg', ids: readonly string[] = book.sessions) => ids.flatMap(id =>
  engine.sessionReport(book.coast, book.workouts, id)!.lifts.filter(l => l.status === 'new-ground')
    .map(l => ({ id, title: l.title, corners: l.newCorners, fact: plain(newGroundFact(book.lift(l.key)!, l.newCorners, id, units))! })));

/** Counts the same thing from the logged sets alone, without columns, edges, events or marks. `doubtful` sets take nothing and beat nothing. `typed` gives a weight as it was entered. */
function recount(workouts: Workout[], mapped: Set<string>, doubtful: Set<string> = new Set(), typed = (kg: number) => kg): QuietSessions {
  const before = new Map<string, { kg: number; reps: number; doubt: boolean; day: string }[]>();
  const story: QuietSessions = { quiet: 0, total: 0, latestId: null };
  const inOrder = [...workouts].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || (a.id < b.id ? -1 : 1));
  for (const { id, start, exercises } of inOrder) {
    const day = new Date(start).toDateString();
    const fresh: boolean[] = [];
    for (const title of new Set(exercises.map(e => e.title).filter(t => mapped.has(t)))) {
      const sets = exercises.filter(e => e.title === title).flatMap(e => e.sets)
        .filter(s => s.type !== 'warmup' && (s.kg ?? 0) > 0 && (s.reps ?? 0) >= 1)
        .map(s => ({ kg: typed(s.kg!), reps: s.reps!, day, doubt: doubtful.has(`${id}/${title}/${s.kg}/${s.reps}`) }));
      const old = before.get(title) ?? [];
      const sure = old.filter(o => !o.doubt);
      if (new Set(old.map(o => o.day).filter(d => d !== day)).size >= 3) {
        for (const s of sets.filter(x => !x.doubt && !old.some(o => o.kg + 0.05 >= x.kg && o.reps >= x.reps))) {
          fresh.push(sure.some(o => o.kg + 0.05 >= s.kg)
            && sure.some(o => o.kg * o.reps + 1e-6 >= s.kg * s.reps)
            && sure.some(o => o.kg * (30 + o.reps) + 1e-6 >= s.kg * (30 + s.reps)));
        }
      }
      before.set(title, [...old, ...sets]);
    }
    if (fresh.length > 0) story.total++;
    if (fresh.length > 0 && fresh.every(Boolean)) { story.quiet++; story.latestId = id; }
  }
  return story;
}
const inPounds = (kg: number) => Math.round(kg / 0.45359237 * 2) / 2;
const titles = (book: Book) => new Set(book.coast.lifts.map(l => l.title));
const doubtful = (book: Book) => new Set(book.coast.lifts.flatMap(l => l.suspects.map(m => `${m.workoutId}/${l.title}/${m.kg}/${m.reps}`)));

describe('one set beside the usual records', () => {
  it('sees each record by itself', () => {
    const before: Pair[][] = [[[100, 1]], [[50, 10]], [[20, 30]]];
    expect(recordsOf([...before, [[101, 1]]], [101, 1])).toEqual({ heaviest: true, volume: false, estimate: true, mostBefore: null });
    expect(recordsOf([...before, [[21, 30]]], [21, 30])).toEqual({ heaviest: false, volume: true, estimate: false, mostBefore: 10 });
    expect(recordsOf([...before, [[90, 5]]], [90, 5])).toEqual({ heaviest: false, volume: false, estimate: true, mostBefore: 1 });
    expect(recordsOf([...before, [[60, 6]]], [60, 6])).toEqual({ heaviest: false, volume: false, estimate: false, mostBefore: 1 });
  });

  it('does not call a tie a new best', () => {
    // Level with the heaviest weight.
    expect(recordsOf([[[100, 1]], [[50, 20]], [[80, 12]], [[100, 2]]], [100, 2])).toEqual({ heaviest: false, volume: false, estimate: false, mostBefore: 1 });
    // Level on volume: 60 × 10 and 40 × 15.
    expect(recordsOf([[[100, 1]], [[40, 15]], [[90, 3]], [[60, 10]]], [60, 10])).toMatchObject({ heaviest: false, volume: false });
    // Level on the estimate: 80 × 15 and 90 × 10 both give 120.
    expect(recordsOf([[[100, 1]], [[80, 15]], [[20, 5]], [[90, 10]]], [90, 10])).toEqual({ heaviest: false, volume: false, estimate: false, mostBefore: 1 });
  });

  it('takes 61.23 kg and 61.235 kg for the same weight', () => {
    const days: Pair[][] = [[[61.23, 10]], [[61.23, 9]], [[40, 40]], [[61.235, 11]]];
    expect(recordsOf(days, [61.235, 11])).toEqual({ heaviest: false, volume: false, estimate: false, mostBefore: 10 });
    const tie = recordsOf([[[61.23, 10]], [[61.23, 9]], [[61.23, 8]], [[61.235, 10]]], [61.235, 10]);
    expect(tie).toEqual({ heaviest: false, volume: false, estimate: false, mostBefore: 10 });
  });

  it('looks at earlier sessions only, also at one of the same day', () => {
    const workouts = log(...EASY, [[50, 5], [60, 5]], [[70, 5], [50, 7]]);
    const later = workouts[4]!;
    later.start = new Date(2026, 0, 4, 18).toISOString();
    const lift = ownBook(workouts).coast.lifts[0]!;
    expect(usualRecords(lift, { kg: 50, reps: 5 }, 'd4')).toEqual({ heaviest: true, volume: true, estimate: true, mostBefore: null });
    expect(usualRecords(lift, { kg: 50, reps: 7 }, 'd5')).toEqual({ heaviest: false, volume: true, estimate: false, mostBefore: 5 });
  });

  it('does not let a possible typo hide a real best', () => {
    const book = ownBook(log([[100, 5]], [[100, 5]], [[100, 5]], [[700, 5]], [[100, 5]], [[105, 6]]));
    const lift = book.coast.lifts[0]!;
    expect(lift.suspects).toMatchObject([{ kg: 700, reps: 5 }]);
    // The reps before it are read from the map, on which the 700 stands.
    expect(usualRecords(lift, { kg: 105, reps: 6 }, 'd6')).toEqual({ heaviest: true, volume: true, estimate: true, mostBefore: 5 });
    expect(quietSessions(book)).toEqual({ quiet: 0, total: 1, latestId: null });
    book.keep(lift.suspects[0]!);
    expect(quietSessions(book)).toEqual({ quiet: 1, total: 2, latestId: 'd6' });
  });
});

describe('the count over a history', () => {
  it('finds 41 of 311 in the sample, as a loop over its sets does', () => {
    const book = sampleBook();
    expect(quietSessions(book)).toEqual({ quiet: 41, total: 311, latestId: 'sample-0574' });
    expect(quietSessions(book)).toEqual(recount(sample, titles(book)));
    expect(plain(quietWords(quietSessions(book)))).toBe('311 sessions took new ground. In 41 of them, none of those sets was a new best for weight, set volume or estimated max.');
    expect(SAMPLE_GROUND).toBe(plain(quietWords(quietSessions(book))));
  });

  it('calls the same sessions new ground as the session page', () => {
    const book = sampleBook();
    const called = book.sessions.filter(id => engine.sessionReport(book.coast, book.workouts, id)!.lifts.some(l => l.status === 'new-ground'));
    expect(quietSessions(book).total).toBe(called.length);
  }, 30_000);

  it.each(lifterNames)('counts %s as a loop over its sets does', name => {
    const workouts = lifters[name]();
    const book = ownBook(workouts);
    expect(quietSessions(book)).toEqual(recount(workouts, titles(book), doubtful(book), name === 'pounds' ? inPounds : undefined));
  });

  it.each([2, 3, 5])('counts a log kept in pounds the same when kilograms have %i decimals', decimals => {
    const workouts = lifters.pounds();
    for (const set of workouts.flatMap(w => w.exercises.flatMap(e => e.sets))) set.kg = Number(set.kg!.toFixed(decimals));
    expect(quietSessions(ownBook(workouts))).toEqual(recount(workouts, titles(ownBook(workouts)), undefined, inPounds));
    // 135 lb × 8 and 120 lb × 9 are both 1,080 lb.
    const lb = (weight: number) => Number((weight * 0.45359237).toFixed(decimals));
    expect(recordsOf([[[lb(200), 1]], [[lb(120), 9]], [[lb(45), 5]], [[lb(135), 8]]], [lb(135), 8]).volume).toBe(false);
  });

  it('counts nothing on fewer than 3 earlier training days', () => {
    const quiet: Pair[] = [[60, 6]];
    const days: Pair[][] = [[[100, 1]], [[50, 10]], [[20, 30]], quiet];
    expect(quietSessions(ownBook(log(...days)))).toEqual({ quiet: 1, total: 1, latestId: 'd4' });
    const early = ownBook(log([...days[0]!, ...days[1]!, ...days[2]!], [[20, 5]], quiet));
    expect(quietSessions(early)).toEqual({ quiet: 0, total: 0, latestId: null });
    expect(reportOf(early, 'd3').line).toBeNull();
    // Two sessions on one day are one training day.
    const sameDay = log(...days);
    sameDay[1]!.start = new Date(2026, 0, 1, 18).toISOString();
    expect(quietSessions(ownBook(sameDay)).total).toBe(0);
  });

  it('is not quiet when another set or another lift of the session was a record', () => {
    const days: Pair[][] = [[[100, 1]], [[50, 10]], [[20, 30]]];
    expect(quietSessions(ownBook(log(...days, [[60, 6], [110, 1]])))).toMatchObject({ quiet: 0, total: 1 });
    const workouts = log(...days, [[60, 6]]);
    for (const [i, w] of workouts.entries()) w.exercises.push({ ...w.exercises[0]!, title: 'Row', sets: [{ ...w.exercises[0]!.sets[0]!, kg: i === 3 ? 30 : 20, reps: 5 }] });
    expect(quietSessions(ownBook(workouts))).toMatchObject({ quiet: 0, total: 1 });
  });

  it('follows a hidden set, and one put back', () => {
    const book = sampleBook();
    const lift = book.coast.lifts.find(l => l.title.startsWith('Seated Shoulder Press'))!;
    const sets = lift.marks.filter(m => m.workoutId === 'sample-0574' && m.kg === 65 && m.reps === 15);
    expect(sets).toHaveLength(2);
    book.hide(sets[0]!, true);
    expect(quietSessions(book)).toEqual({ quiet: 41, total: 311, latestId: 'sample-0574' });
    book.hide(sets[1]!, true);
    const hidden = quietSessions(book);
    expect(hidden).toMatchObject({ quiet: 40, total: 310 });
    expect(hidden.latestId).not.toBe('sample-0574');
    for (const set of sets) book.hide(set, false);
    expect(quietSessions(book)).toEqual({ quiet: 41, total: 311, latestId: 'sample-0574' });
  });

  it('leaves out a possible typo until it is judged right', () => {
    const book = ownBook(lifters.typos());
    for (const typo of book.coast.lifts.flatMap(l => l.suspects)) {
      const before = quietSessions(book).total;
      book.keep(typo);
      expect(quietSessions(book)).toEqual(recount(book.workouts, titles(book), doubtful(book)));
      expect(quietSessions(book).total).toBeGreaterThanOrEqual(before);
    }
    expect(doubtful(book).size).toBe(0);
  });

  it('names a doubted set as the latest new ground once it is judged right', () => {
    const book = ownBook(log([[100, 10]], [[100, 10]], [[100, 10]], [[100, 10]], [[100, 11]], [[100, 10]], [[100, 10]], [[200, 10]]));
    const [typo] = book.suspects(book.coast.lifts[0]!);
    expect(typo).toMatchObject({ kg: 200, reps: 10 });
    expect(latestGround(book)!.id).toBe('d5');
    book.keep(typo!);
    expect(latestGround(book)).toMatchObject({ id: 'd8', set: { kg: 200, reps: 10 } });
  });

  it('works it out once for each state of a book', () => {
    const book = sampleBook();
    expect(quietSessions(book)).toBe(quietSessions(book));
  });

  it('says nothing without a quiet session, and "all" without an exception', () => {
    const words = (quiet: number, total: number) => plain(quietWords({ quiet, total, latestId: null }));
    expect([words(0, 0), words(0, 9)]).toEqual([null, null]);
    expect(words(1, 1200)).toMatch(/^1,200 sessions took new ground\. In 1 of them, none /);
    expect([quietWords({ quiet: 4, total: 4, latestId: null }, 5), typeof quietWords({ quiet: 1, total: 5, latestId: null }, 5)]).toEqual([null, 'string']);
    expect(words(1, 1)).toMatch(/^1 session took new ground\. In all of them, none /);
  });
});

describe('the line under the headline', () => {
  it('is there for 65 kg × 15 on 24 Nov 2026, right after what stood before', () => {
    const { report, lead, line, detail } = reportOf(sampleBook(), 'sample-0574');
    expect(new Date(report.t).toDateString()).toBe('Tue Nov 24 2026');
    expect(lead).toMatchObject({ kind: 'new-ground', set: { kg: 65, reps: 15 } });
    expect(line).toBe(QUIET_LINE);
    expect(detail[0]).toMatch(/Until then the most at 65 kg or heavier was \d+ reps\.$/);
    expect(detail[1]).toBe('Not the heaviest set on this lift, the biggest set volume or the best estimated max.');
    // The headline and the first line already say that the set is new.
    expect(detail.join(' ').match(/never/gi)).toHaveLength(1);
  });

  it('is not there for 40 kg × 20 on 21 Dec 2026, the opening session', () => {
    const book = sampleBook();
    const { report, lead, line, detail } = reportOf(book, book.openingSession!);
    expect(new Date(report.t).toDateString()).toBe('Mon Dec 21 2026');
    expect(lead).toMatchObject({ kind: 'new-ground', set: { kg: 40, reps: 20 } });
    expect(line).toBeNull();
    expect(detail.join()).not.toMatch(/Still never done/);
  });

  it('never calls a set that equals the heaviest one "not the heaviest"', () => {
    const { line } = reportOf(ownBook(log([[100, 1]], [[50, 20]], [[80, 12]], [[100, 2]])), 'd4');
    expect(line).toBe(LEVEL_LINE);
    // It speaks of one set, for the row of another lift may name a best.
    expect(LEVEL_LINE).toBe('This set is no new best for weight, set volume or estimated max.');
  });

  it.each([['sample-0550', 75, 7], ['sample-0168', 30, 15], ['sample-0233', 7.5, 26]])('is not there on %s, where the set named after it was a best', (id, kg, reps) => {
    const { lead, line, detail } = reportOf(sampleBook(), id);
    expect(lead).toMatchObject({ kind: 'new-ground', alsoNew: [{ kg, reps }] });
    expect(detail.join(' ')).toContain(`Also ${kg} kg × ${reps}.`);
    expect(line).toBeNull();
    expect(detail.join(' ')).not.toMatch(/[Nn]o new best|Not the heaviest/);
  });

  it('is not there beside a new heaviest set', () => {
    const { line, detail } = reportOf(ownBook(log([[40, 30]], [[60, 5]], [[40, 10]], [[60, 6], [62.5, 3]])), 'd4');
    expect(detail.at(-1)).toBe('Also 62.5 kg × 3.');
    expect(line).toBeNull();
  });

  it.each(MOST)('is true of every session of %s', name => {
    const book = name === 'sample' ? sampleBook() : ownBook(lifters[name]());
    const seen = { quiet: 0, level: 0 };
    for (const id of book.sessions) {
      const { lead, line } = reportOf(book, id);
      if (line === null) continue;
      if (lead.kind !== 'new-ground') throw new Error(`${id} has the line without new ground`);
      const { set } = lead;
      const lift = book.lift(lead.liftKey)!;
      const sure = lift.marks.filter(m => m.t < set.t && !lift.suspects.includes(m));
      for (const m of lead.alsoNew) {
        expect(sure.some(o => o.kg + 0.05 >= m.kg) && sure.some(o => o.kg * o.reps + 0.01 >= m.kg * m.reps) && sure.some(o => o.kg * (30 + o.reps) + 0.01 >= m.kg * (30 + m.reps)), `${id} also`).toBe(true);
      }
      const beats = [sure.some(m => m.kg > set.kg + 0.05), sure.some(m => m.kg * m.reps > set.kg * set.reps + 0.01), sure.some(m => m.kg * (30 + m.reps) > set.kg * (30 + set.reps) + 0.01)];
      expect(line, id).toBe(beats.every(Boolean) ? QUIET_LINE : LEVEL_LINE);
      seen[line === QUIET_LINE ? 'quiet' : 'level']++;
    }
    if (name === 'sample') expect(seen).toEqual({ quiet: 51, level: 16 });
  }, 60_000);
});

describe('the facts of the new ground rows', () => {
  it('says what stood before on Chest Press, 21 Dec', () => {
    const book = sampleBook();
    const fact = (units: 'kg' | 'lb') => rowsOf(book, units, [book.openingSession!]).find(r => r.title === 'Chest Press (Machine)')!.fact;
    expect(fact('kg')).toBe('75 kg × 17, before that 16 reps');
    expect(fact('lb')).toBe('165.3 lb × 17, before that 16 reps');
  });

  it('says heaviest yet, joins two and leaves out the rest', () => {
    const facts = (...today: Pair[]) => rowsOf(ownBook(log(...EASY, today))).map(r => r.fact);
    expect(facts([80, 10])).toEqual(['80 kg × 10, heaviest yet']);
    expect(facts([80, 4], [20, 6])).toEqual(['20 kg × 6, before that 5 reps; 80 kg × 4, heaviest yet']);
    // The first of two heavier sets was passed the same day.
    expect(facts([80, 4], [70, 8])).toEqual(['70 kg × 8, heavier than before; 80 kg × 4, heaviest yet']);
    expect(facts([80, 4], [70, 8], [20, 12])).toEqual(['20 kg × 12, before that 5 reps; 70 kg × 8, heavier than before']);
    expect(rowsOf(ownBook(log([[20, 1]], [[20, 1]], [[20, 1]], [[20, 2]])))[0]!.fact).toBe('20 kg × 2, before that 1 rep');
  });

  it('says so when the most reps before were done with more weight', () => {
    expect(rowsOf(ownBook(log([[60, 5]], [[100, 8]], [[60, 5]], [[60, 10]])))[0]!.fact).toBe('60 kg × 10, before that 8 reps with more weight');
  });

  it.each(MOST)('is true of every row of %s', name => {
    const workouts = name === 'sample' ? sample : lifters[name]();
    const book = name === 'sample' ? sampleBook() : ownBook(workouts);
    for (const { id, title, corners, fact } of rowsOf(book)) {
      const lift = book.coast.lifts.find(l => l.title === title)!;
      const first = lift.marks.findIndex(m => m.workoutId === id);
      const parts = fact.split('; ');
      expect(parts).toHaveLength(Math.min(2, corners.length));
      parts.forEach((part, i) => {
        const { kg, reps } = corners[i]!;
        const before = lift.marks.slice(0, first).filter(m => m.kg + 0.05 >= kg);
        const said = /before that (\d+) reps?( with more weight)?$/.exec(part);
        if (said) expect(before.some(m => m.kg <= kg + 0.05 && m.reps === Number(said[1])), `${id} ${title}`).toBe(!said[2]);
        if (said) expect([Number(said[1]) < reps, Number(said[1])], `${id} ${title}`).toEqual([true, Math.max(...before.map(m => m.reps))]);
        else expect(before, `${id} ${title}`).toEqual([]);
        if (part.endsWith('heaviest yet')) expect(lift.marks.filter(m => m.t <= lift.marks[first]!.t).every(m => m.kg <= kg + 0.05), `${id} ${title}`).toBe(true);
      });
    }
  }, 60_000);

  it('keeps the three flags and the quiet rule apart', () => {
    expect(isQuiet({ heaviest: false, volume: false, estimate: false, mostBefore: null })).toBe(true);
    for (const flag of ['heaviest', 'volume', 'estimate'] as const) expect(isQuiet({ heaviest: false, volume: false, estimate: false, mostBefore: 3, [flag]: true })).toBe(false);
  });
});
