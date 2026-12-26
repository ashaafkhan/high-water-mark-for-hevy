import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lifterNames, lifters } from '../../tests/fixtures/lifters';
import { tooLight } from '../engine/light';
import type { Coast, Lift, Mark, Workout } from '../types';
import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { Book } from './book';
import { date, dayOf } from './format';
import { typoKind, typoWords } from './typo';

const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const sampleBook = () => new Book(sample, { sample: true, username: null, clock: 0 });
const T0 = new Date(2026, 0, 1, 12).getTime();

/** One lift, one workout for each entry, a day apart. */
function liftOf(...days: [number, number][][]): Lift {
  const workouts = days.map((sets, d): Workout => ({
    id: `w${d}`, title: 'A', start: new Date(T0 + d * 86_400_000).toISOString(), end: new Date(T0 + d * 86_400_000).toISOString(),
    exercises: [{ title: 'Press', templateId: null, sets: sets.map(([kg, reps], index) => ({ index, type: 'normal', kg, reps, km: null, sec: null, rpe: null })) }],
  }));
  return engine.buildCoast(workouts).lifts[0]!;
}
const flagged = (lift: Lift) => lift.suspects.map(m => `${typoKind(lift, m)} ${m.kg}`);

/** The four conditions of the rule, each read on its own. */
function lightSets({ marks }: Lift): Mark[] {
  const sorted = marks.map(m => m.kg).sort((a, b) => a - b);
  const half = sorted.length / 2;
  const median = Number.isInteger(half) ? (sorted[half - 1]! + sorted[half]!) / 2 : sorted[Math.floor(half)]!;
  if (new Set(marks.map(m => dayOf(m.t))).size < 5) return [];
  return marks.filter(m => m.kg < median * 0.3)
    .filter(mark => !marks.some(m => m !== mark && m.kg <= mark.kg + 0.05))
    .filter(mark => marks.every(m => m === mark || m.kg > mark.kg * 2 + 0.05));
}
const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});

describe('sets that are far too light', () => {
  it('are two in the sample, and none is too heavy', () => {
    const found = engine.buildCoast(sample).lifts.flatMap(lift => lift.suspects.map(m => [lift.title, m.kg, plain(date(m.t)), typoKind(lift, m)]));
    expect(found).toHaveLength(2);
    expect(found).toContainEqual(['Chest Press (Machine)', 7, '21 Dec 2026', 'light']);
    expect(found).toContainEqual(['Lateral Raise (Dumbbell)', 2, '1 Jun 2026', 'light']);
  });

  it.each([['Preacher Curl (Machine)', 2.5], ['Shoulder Press (Machine Plates)', 2.5], ['Hack Squat (Machine)', 5], ['Leg Press (Machine)', 20]])('leave %s at %s kg alone', (title, kg) => {
    const lift = engine.buildCoast(sample).lifts.find(l => l.title === title)!;
    expect(lift.marks.some(m => m.kg === kg)).toBe(true);
    const sorted = lift.marks.map(m => m.kg).sort((a, b) => a - b);
    expect(kg, 'a plain 30% rule would have flagged it').toBeLessThan(sorted[sorted.length >> 1]! * 0.3);
    if (title.startsWith('Leg Press')) expect(lift.weights.slice(0, 2)).toEqual([20, 40]);
    expect(lift.suspects).toEqual([]);
  });

  it('need five training days', () => {
    expect(flagged(liftOf([[60, 8]], [[60, 8]], [[60, 8]], [[60, 8], [6, 8]]))).toEqual([]);
    expect(flagged(liftOf([[60, 8]], [[60, 8]], [[60, 8]], [[60, 8]], [[60, 8], [6, 8]]))).toEqual(['light 6']);
    // Many sets on few days are still few days.
    expect(flagged(liftOf([[60, 8], [60, 8]], [[60, 8], [60, 8]], [[60, 8], [6, 8]]))).toEqual([]);
  });

  it('are not flagged when the weight was used twice, also when it was rounded differently', () => {
    const days: [number, number][][] = [[[60, 8]], [[60, 8]], [[60, 8]], [[60, 8]]];
    expect(flagged(liftOf(...days, [[6, 8], [6, 8]]))).toEqual([]);
    expect(flagged(liftOf(...days, [[6, 8], [6.02, 8]]))).toEqual([]);
  });

  it('are not flagged when somebody worked up from there', () => {
    const steps = Array.from({ length: 17 }, (_, i): [number, number][] => [[20 + 5 * i, 8]]);
    expect(steps.at(-1)).toEqual([[100, 8]]);
    expect(flagged(liftOf(...steps, ...steps.slice(-8)))).toEqual([]);
  });

  it('lie under 30% of the median, with the next weight more than twice as heavy', () => {
    const at = (kg: number, next = 60) => flagged(liftOf([[next, 8]], [[60, 8]], [[60, 8]], [[60, 8]], [[60, 8]], [[kg, 8]]));
    expect(at(17.9)).toEqual(['light 17.9']);
    expect(at(18)).toEqual([]);
    expect(at(10, 20)).toEqual([]);
    expect(at(10, 21)).toEqual(['light 10']);
  });

  it('are found on the first day too, and beside a set that is too heavy', () => {
    expect(flagged(liftOf([[6, 8]], [[60, 8]], [[60, 8]], [[60, 8]], [[60, 8]]))).toEqual(['light 6']);
    expect(flagged(liftOf([[60, 8]], [[60, 8]], [[600, 8]], [[60, 8]], [[60, 8], [6, 8]]))).toEqual(['heavy 600', 'light 6']);
  });

  it('follow the rule on every lift, and the invented lifters have none', () => {
    for (const workouts of [sample, ...lifterNames.map(n => lifters[n]())]) {
      for (const lift of engine.buildCoast(workouts).lifts) {
        const found = lightSets(lift);
        expect([tooLight(lift.marks)].filter(m => m !== null), lift.title).toEqual(found);
        expect(lift.suspects.filter(m => typoKind(lift, m) === 'light')).toEqual(found);
        if (workouts !== sample) expect(found).toEqual([]);
      }
    }
    expect(engine.buildCoast(lifters.typos()).lifts.flatMap(flagged).sort()).toEqual(['heavy 400', 'heavy 700']);
    expect(tooLight([])).toBeNull();
  });

  it('do not change what any session of the sample says', () => {
    const coast = engine.buildCoast(sample);
    const unflagged: Coast = { ...coast, lifts: coast.lifts.map(lift => ({ ...lift, suspects: [] })) };
    for (const { id } of sample) {
      const [with_, without] = [coast, unflagged].map(c => { const report = engine.sessionReport(c, sample, id)!; return { report, lead: insights.lead(report, c) }; });
      expect(with_, id).toEqual(without);
    }
    expect(insights.latestNewGround(sample, coast)).toBe('sample-0591');
  }, 60_000);
});

describe('the note about a possible typo', () => {
  const press = (book: Book) => book.liftAt('chest-press-machine')!;

  it('says which way the set is off', () => {
    const light = press(sampleBook());
    const { title, text } = typoWords(light, light.suspects[0]!, 'kg');
    expect(plain(`${title} ${text}`)).toBe('Possible typo: 7 kg × 15. It is far lighter than every other set of this lift, warm-ups aside. Hiding it changes this app only, never Hevy.');
    const heavy = liftOf([[60, 8]], [[600, 8]], [[62.5, 8]]);
    const words = typoWords(heavy, heavy.suspects[0]!, 'kg');
    expect(plain(`${words.title} ${words.text}`)).toBe('Possible typo: 600 kg × 8. It is far heavier than every earlier set, and no later set comes near it. Hiding it changes this app only, never Hevy.');
    expect(plain(typoWords(light, light.suspects[0]!, 'lb').title)).toBe('Possible typo: 15.4 lb × 15.');
  });

  it('goes away with the set, and comes back with it', () => {
    const book = sampleBook();
    const [typo] = book.suspects(press(book));
    book.hide(typo!, true);
    const reopened = sampleBook();
    expect([press(reopened).weights[0], press(reopened).weights.at(-1)]).toEqual([40, 75]);
    expect(press(reopened).suspects).toEqual([]);
    reopened.hide(typo!, false);
    expect(press(sampleBook()).suspects).toEqual([typo]);
  });

  it('stays away once the set was judged right', () => {
    const book = sampleBook();
    book.keep(press(book).suspects[0]!);
    for (const b of [book, sampleBook()]) {
      expect(press(b).suspects).toEqual([]);
      expect(b.suspects(press(b))).toEqual([]);
      expect(press(b).weights[0]).toBe(7);
    }
  });
});
