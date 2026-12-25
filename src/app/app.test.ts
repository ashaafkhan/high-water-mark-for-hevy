import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, lifters, type LifterName } from '../../tests/fixtures/lifters';
import type { Workout } from '../types';
import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { Book } from './book';
import { amount, count, date, dayOf, endOfDay, isoDay, list, loggedUnits, parseDay, plural, setText } from './format';
import { partition, shortNames } from './coastline';
import { buildChart, frameAt } from './adapters/map';
import { clearHidden, expireHidden, KEEP_MS, lastAccount, loadHidden, saveHidden } from './hidden';
import { matches } from './picker';
import { hrefOf, parseRoute, slug, slugs, type Route } from './router';
import { momentOf } from './timeline';
import { breakAt, coastCaption, coastWords, cornerOf, groundTaken, justPast, leadLift, leadWords, liftNow, matchedMarks, setsText, spotNote, stateWords, ticks, unmappedIn, whyNothing, windowWords } from './words';

const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});
const bookOf = (name: LifterName) => new Book(lifters[name](), { sample: false, username: 'ann', clock: FIXTURE_NOW, syncedAt: FIXTURE_NOW });

describe('addresses', () => {
  const at = (path: string) => parseRoute(new URL(path, 'https://x.test'));
  it('reads every page, with and without the sample', () => {
    expect(at('/')).toEqual({ page: 'landing', sample: false });
    expect(at('/sample')).toEqual({ page: 'session', sample: true });
    expect(at('/session#abc')).toEqual({ page: 'session', sample: false, id: 'abc' });
    expect(at('/sample/lifts/leg-press?on=2025-11-10')).toEqual({ page: 'lift', sample: true, id: 'leg-press', on: '2025-11-10' });
    expect(at('/lifts#leg-press?on=2025-11-10')).toEqual({ page: 'lift', sample: false, id: 'leg-press', on: '2025-11-10' });
    expect(at('/lifts#?on=2025-11-10')).toEqual({ page: 'lifts', sample: false, on: '2025-11-10' });
    for (const page of ['lifts', 'how', 'data', 'privacy']) expect(at(`/${page}`).page).toBe(page);
  });
  it('sends anything else to the missing page', () => {
    for (const path of ['/nope', '/how/x', '/lifts/a', '/session/abc', '/sample/lifts/a/b', '/constructor', '/__proto__']) expect(at(path).page).toBe('missing');
    expect(at('/lifts#%E0%A4%A').page).toBe('lift');
  });
  it('writes addresses it can read back', () => {
    const routes: Route[] = [
      { page: 'session', sample: true, id: 'a/b?c' }, { page: 'session', sample: false, id: 'a/b?c#d' }, { page: 'lift', sample: false, id: 'ベンチ', on: '2026-01-02' }, { page: 'lifts', sample: false, on: '2026-01-02' }, { page: 'lifts', sample: true, on: '2026-01-02' }, { page: 'how', sample: false },
    ];
    for (const route of routes) expect(at(hrefOf(route))).toEqual(route);
  });
  it('sends nothing about a connected account to the host', () => {
    for (const page of ['session', 'lift', 'lifts'] as const) {
      const { pathname, search, hash } = new URL(hrefOf({ page, sample: false, id: page === 'lifts' ? undefined : 'secret', on: '2026-01-02' }), 'https://x.test');
      expect(pathname + search).toBe(page === 'session' ? '/session' : '/lifts');
      expect(hash).not.toBe('');
    }
  });
  it('gives every lift its own stable address', () => {
    expect(slug('Lat Pulldown - Close Grip (Cable)')).toBe('lat-pulldown-close-grip-cable');
    expect(slug('🔥')).toBe('lift');
    expect([...slugs([{ key: 'b', title: 'Row', firstT: 2 }, { key: 'a', title: 'row!', firstT: 1 }]).values()]).toEqual(['row', 'row-2']);
    for (const name of ['awkwardNames', 'ninetyExercises'] as const) {
      const book = bookOf(name);
      for (const lift of book.coast.lifts) {
        const route = at(hrefOf({ page: 'lift', sample: false, id: book.addressOf(lift.key) }));
        expect(book.liftAt(route.id!)).toBe(lift);
      }
    }
  });
});

describe('numbers and dates', () => {
  it('shows pounds as they were typed', () => {
    for (const lb of [135, 45, 2.5, 72.5, 1.25, 315]) expect(amount(Number((lb * 0.45359237).toFixed(3)), 'lb')).toBe(String(lb));
    expect(amount(61.25, 'kg')).toBe('61.25');
    expect(amount(35, 'lb')).toBe('77.2');
  });
  it('tells a log kept in pounds from one kept in kilograms', () => {
    const weights = (workouts: Workout[]) => workouts.flatMap(w => w.exercises.flatMap(e => e.sets.map(s => s.kg ?? 0))).filter(kg => kg > 0);
    expect(loggedUnits(weights(lifters.pounds()))).toBe('lb');
    for (const name of ['sixHundred', 'fortyNoEffort', 'fiveWorkouts', 'oneWorkout', 'bodyweightOnly'] as const) expect(loggedUnits(weights(lifters[name]())), name).toBe('kg');
    expect(loggedUnits(weights(sample))).toBe('kg');
  });
  it('counts and lists', () => {
    expect(count(1234567)).toBe('1,234,567');
    expect(plain(plural(1, 'day'))).toBe('1 day');
    expect(list(['a', 'b', 'c'])).toBe('a, b and c');
  });
  it('keeps days whole across a change of clocks', () => {
    const start = new Date(2026, 0, 1, 18).getTime();
    for (let n = 0; n < 400; n++) expect(dayOf(endOfDay(start, n))).toBe(dayOf(start) + n);
    expect(isoDay(parseDay('2026-03-29')!)).toBe('2026-03-29');
    for (const bad of ['2026-02-30', '26-1-1', '', null, 'x']) expect(parseDay(bad)).toBeNull();
  });
});

describe('the sentence about a session', () => {
  const say = (workouts: Workout[], id: string, clock: number | null = null) => {
    const coast = engine.buildCoast(workouts);
    const report = engine.sessionReport(coast, workouts, id)!;
    const lead = insights.lead(report, coast);
    return { lead, report, coast, words: leadWords(lead, report, coast, { units: 'kg', clock }) };
  };

  it('leads with an old mark done again', () => {
    const last = sample.find(w => w.start.startsWith('2026-12-15'))!;
    const { words } = say(sample, last.id);
    expect(words.lift).toBe('Lat Pulldown (Cable)');
    expect(plain(words.headline)).toBe('50 kg × 15 was new ground on 20 Jun 2025. This session it was done twice.');
    expect(plain(say(sample, last.id, Date.parse(last.start)).words.headline)).toMatch(/Today you did it twice\.$/);
    expect(plain(say(sample, last.id, Date.parse(last.start) + 86_400_000).words.headline)).toMatch(/Yesterday you did it twice\.$/);
  });

  it('is true for every session of every lifter', () => {
    const histories = [sample, ...(['sixHundred', 'pounds', 'typos', 'sixMonthBreak', 'sameExerciseTwice', 'fiveWorkouts', 'nullsAndEmpties', 'bodyweightOnly'] as const).map(n => lifters[n]())];
    const kinds = new Set<string>();
    const yours = (text: string) => /\byou/i.test(text);
    for (const workouts of histories) {
      const coast = engine.buildCoast(workouts);
      for (const { id } of workouts) {
        const report = engine.sessionReport(coast, workouts, id)!;
        const lead = insights.lead(report, coast);
        kinds.add(lead.kind);
        const { headline, detail, lift: named } = leadWords(lead, report, coast, { units: 'kg', clock: null });
        const all = plain([headline, ...detail].join(' '));
        // Every headline names a lift of this session, and never talks to the reader about somebody else's sets.
        if (lead.kind === 'nothing-mapped') expect(named).toBeNull();
        else expect(report.lifts.map(l => l.title.trim() || 'Untitled')).toContain(named);
        expect(yours(all)).toBe(false);
        const moved = coast.lifts.some(l => l.events.some(e => e.workoutId === id));
        if (/No lift went past/.test(all)) expect(moved, id).toBe(false);
        const featured = leadLift(lead, coast);
        if (/No set has gone past it/.test(all)) {
          const c = cornerOf(featured!, (lead as { set: { kg: number; reps: number } }).set);
          expect(featured!.edge).toContainEqual(c);
        }
        expect(all).not.toMatch(/undefined|null|NaN|!|squares?\b|past everything/);
        if ('set' in lead) expect(headline.startsWith(setText(lead.set, 'kg')), id).toBe(true);
        const kgOf = (kg: number) => (m: { kg: number }) => Math.abs(m.kg - kg) <= 0.05;
        if ('easier' in lead && lead.easier) {
          const same = featured!.marks.filter(m => kgOf(lead.set.kg)(m) && m.reps === lead.set.reps);
          const today = same.filter(m => m.workoutId === id).map(m => m.rpe!);
          const then = same.filter(m => dayOf(m.t) === dayOf(lead.easier!.date)).map(m => m.rpe).filter(r => r !== null);
          expect(all).toContain(`Logged at RPE ${Math.min(...then)} on ${plain(date(lead.easier.date))} and ${Math.max(...today)} this time.`);
          expect(Math.max(...today)).toBeLessThan(Math.min(...then));
        }
        if (/ever done/.test(headline)) expect(all).not.toMatch(/went past it/);
        if (lead.kind === 'new-ground' && lead.set.type === 'dropset') expect(headline).toMatch(/a drop set/);
        if (lead.kind === 'charting' && lead.improved) {
          const soFar = featured!.marks.filter(m => m.t <= report.t);
          if (/heaviest set so far/.test(headline)) expect(soFar.every(m => m.kg <= lead.set.kg + 0.05)).toBe(true);
          if (/most reps so far at that weight/.test(headline)) expect(Math.max(...soFar.filter(kgOf(lead.set.kg)).map(m => m.reps))).toBe(lead.set.reps);
        }
        if (lead.kind === 'new-ground') {
          const lift = coast.lifts.find(l => l.key === lead.liftKey)!;
          const { kg } = cornerOf(lift, lead.set);
          const before = lift.marks.slice(0, lift.marks.findIndex(m => m.workoutId === id));
          expect(before.some(m => m.kg + 0.05 >= kg && m.reps >= lead.set.reps)).toBe(false);
          const most = /most at .* or heavier was (\d+) rep/.exec(all);
          if (most) expect(Math.max(...before.filter(m => m.kg + 0.05 >= kg).map(m => m.reps))).toBe(Number(most[1]));
          else expect(Math.max(...before.map(m => m.kg))).toBeLessThan(kg);
        }
        if (/level with the most ever done/.test(headline)) expect(report.lifts.find(l => l.key === (lead as { liftKey: string }).liftKey)!.status).toBe('at-the-mark');
      }
    }
    expect([...kinds].sort()).toEqual(['charting', 'matched', 'new-ground', 'nothing-mapped', 'once-best']);
  });

  it('gives the reason for an empty map that fits what was logged', () => {
    const set = (type: 'normal' | 'warmup', kg: number | null, reps: number | null, sec: number | null = null) => ({ index: 0, type, kg, reps, km: null, sec, rpe: null });
    const why = (...exercises: [string, ...ReturnType<typeof set>[]][]) => {
      const workout: Workout = { id: 'w', title: 'A', start: '2026-12-20T10:00:00Z', end: '2026-12-20T11:00:00Z', exercises: exercises.map(([title, ...sets]) => ({ title, templateId: title, sets })) };
      return whyNothing(unmappedIn(workout, new Set()).map(u => u.reason));
    };
    expect(why(['Bench', set('warmup', 60, 5)])).toBe('Only warm-up sets here, and those never count.');
    expect(why(['Curl', set('normal', 20, 10)])).toBe('Every set for a map is hidden.');
    expect(why(['Assisted Pull Up', set('normal', 30, 8)])).toBe('Assisted lifts are left out: a lower number is harder there.');
    expect(why(['Push Up', set('normal', null, 8)], ['Plank', set('normal', null, null, 60)])).toMatch(/none of these have them/);
    expect(why(['Push Up', set('normal', null, 8)], ['Bench', set('warmup', 60, 5)])).toBe('None of these sets can go on a map. The reasons are below.');
    expect(why(['Push Up'])).toBe('No sets were logged.');
  });

  it('names the set on the mark in each row that is level with it', () => {
    const coast = engine.buildCoast(sample);
    for (const { id } of sample.slice(-60)) {
      const report = engine.sessionReport(coast, sample, id)!;
      for (const line of report.lifts.filter(l => l.status === 'at-the-mark')) {
        expect(matchedMarks(coast.lifts.find(l => l.key === line.key)!, report).length, `${id} ${line.title}`).toBeGreaterThan(0);
      }
    }
  });

  it('names the lift while charting, and keeps its promise in an A and B split', () => {
    const forty = lifters.fortyNoEffort();
    for (const n of [1, 5, 6, 7]) {
      const workouts = forty.slice(0, n);
      const { words, lead } = say(workouts, workouts.at(-1)!.id);
      expect(words.lift).toBeTruthy();
      const all = plain([words.headline, ...words.detail].join(' '));
      expect(all).not.toMatch(/next session/);
      if (lead.kind === 'charting' && /can be called the next time/.test(all)) {
        const again = forty.slice(n).find(w => w.exercises.some(e => e.title === words.lift))!;
        const upTo = forty.slice(0, forty.indexOf(again) + 1);
        const later = engine.sessionReport(engine.buildCoast(upTo), upTo, again.id)!;
        expect(later.lifts.find(l => l.title === words.lift)!.status).not.toBe('still-charting');
      }
    }
  });

  it('groups sets by weight in the order they were done', () => {
    const set = (kg: number, reps: number) => ({ kg, reps, t: 0, workoutId: 'w', setIndex: 0, type: 'normal' as const, rpe: null });
    expect(plain(setsText([set(35, 17), set(35, 15), set(30, 12), set(35, 8)], 'kg'))).toBe('35 kg × 17, 15; 30 kg × 12; 35 kg × 8');
  });
});

describe('one lift at one moment', () => {
  const book = new Book(sample, { sample: true, username: null, clock: 0 });

  it('stops the sample on the day of its last session', () => expect(plain(date(book.now))).toBe('24 Dec 2026'));

  it('agrees with the engine at any date on the timeline', () => {
    for (const lift of book.coast.lifts.slice(0, 12)) {
      for (let t = book.coast.firstT; t <= book.now; t = endOfDay(t, 41)) {
        const now = liftNow(lift, book.coast, t);
        const text = plain(stateWords(now, lift, t, book.now, 'kg').join(' '));
        expect(text).not.toMatch(/undefined|null|NaN|%/);
        const wet = engine.tideAt(lift, t, now.window).length > 0;
        expect(now.covered > 0).toBe(wet);
        if (now.state === 'resting' || now.state === 'retired') expect(wet).toBe(false);
        if (now.lastDone === null) expect(text).toMatch(/^Not logged yet/);
        else {
          expect(text).toContain(plain(date(now.lastDone)));
          const moved = lift.events.findLast(e => e.t <= t)!;
          if (now.state !== 'charting') expect(text).toContain(plain(date(moved.t)));
          expect(text).toContain(`${plain(plural(lift.marks.filter(m => m.t <= t).length, 'set'))} on `);
        }
      }
    }
  });

  it('describes a spot the way the map paints it', () => {
    const lift = book.liftAt('lat-pulldown-cable')!;
    const t = book.now;
    const edge = engine.edgeAt(lift, t);
    const tide = engine.tideAt(lift, t, insights.tideWindow(lift, t));
    for (const kg of lift.weights) for (let reps = 1; reps <= 26; reps++) {
      const note = spotNote(lift, { kg, reps }, t, book.now, 'kg');
      const land = engine.isReached(tide, kg, reps) ? 'tide' : engine.isReached(edge, kg, reps) ? 'foreshore' : 'dry';
      expect(note.land).toBe(land);
      expect(note.here.length).toBe(lift.marks.filter(m => m.kg === kg && m.reps === reps).length);
      expect(note.lines.join(' ')).toMatch(land === 'dry' ? /^Never done\. / : /^First reached /);
      const most = Math.max(0, ...lift.marks.filter(m => m.kg + 0.05 >= kg).map(m => m.reps));
      expect(plain(note.lines.join(' '))).toContain(`or heavier: ${most} rep`);
    }
  });

  it('lists only combinations never done, and states the most so far', () => {
    for (const lift of book.coast.lifts) for (const { spot, fact } of justPast(lift, 'kg')) {
      expect(engine.isReached(lift.edge, spot.kg, spot.reps), lift.title).toBe(false);
      const most = Math.max(0, ...lift.marks.filter(m => m.kg + 0.05 >= spot.kg).map(m => m.reps));
      expect(plain(fact)).toContain(`: ${most} rep`);
    }
    expect(justPast(book.liftAt('lat-pulldown-cable')!, 'kg').map(s => plain(s.title))).toEqual(['50 kg × 16', '55 kg × 16']);
  });

  it('opens on the latest session that took new ground', () => {
    expect(book.openingSession).toBe('sample-0591');
    expect(book.sessionHref('sample-0591')).toBe('/sample/session');
    expect(book.sessionHref(book.sessions[0]!)).toBe(`/sample/session/${book.sessions[0]}`);
    const own = bookOf('sixHundred');
    expect(own.openingSession).toBe(own.sessions[0]);
  });

  it('puts what holds first when nothing was done lately', () => {
    const lastSession = book.lastSession(book.now);
    const say = (now: Partial<Parameters<typeof coastWords>[0]>) => plain(coastWords({ drawn: 6, logged: 6, lately: 0, lastSession, away: false, ...now }));
    expect(say({ away: true })).toBe('Last session 24 Dec 2026. Every mark stands.');
    expect(say({})).toBe('None of these 6 lifts were done lately.');
    expect(say({ drawn: 19, logged: 11, lately: 9 })).toBe('9 of these 19 lifts were done lately.');
    expect(say({ lately: 1 })).toBe('1 of these 6 lifts was done lately.');
    expect(say({ lately: 6 })).toBe('All of these 6 lifts were done lately.');
    expect(say({ logged: 0 })).toBe('None of these 6 lifts logged yet.');
    expect(say({ drawn: 1, logged: 1, lately: 1, only: 'Bench Press' })).toBe('Bench Press was done lately.');
  });

  it('says which lifts the coastline holds', () => {
    expect(plain(coastCaption(19, 19, 39, book.now))).toMatch(/^The 19 lifts in use on 24 Dec 2026, side by side along the water\. 39 retired lifts are below\. /);
    expect(plain(coastCaption(12, 19, 1, book.now))).toMatch(/^The 12 most trained of the 19 lifts in use on 24 Dec 2026, .* 1 retired lift is below\. /);
    expect(coastCaption(1, 1, 0, book.now)).not.toMatch(/side by side|outwards/);
  });

  it('shortens a name on the coastline only where it stays clear', () => {
    expect(shortNames(['Lat Pulldown (Cable)', 'Curl (Cable)', 'Curl (Barbell)', 'Squat', 'Squat (Smith)'])).toEqual(['Lat Pulldown', null, null, null, null]);
  });

  it('names new ground on a small map whenever the map shows the accent', () => {
    let named = 0;
    for (const lift of book.coast.lifts.slice(0, 20)) {
      const chart = buildChart(lift, engine);
      for (let t = book.coast.firstT; t <= book.now; t = endOfDay(t, 17)) {
        const taken = groundTaken(lift, liftNow(lift, book.coast, t), t);
        expect(taken.length > 0, `${lift.title} ${isoDay(t)}`).toBe(frameAt(chart, engine, t).before !== null);
        named += taken.length;
      }
    }
    expect(named).toBeGreaterThan(20);
  });

  it('says nothing about later days that the reader could take as final', () => {
    const fly = book.liftAt('cable-fly-crossovers')!;
    const on = (day: string) => parseDay(day)!;
    expect(plain(spotNote(fly, { kg: 10, reps: 28 }, on('2025-08-28'), book.now, 'kg').lines.join(' '))).toContain('Not matched on a later day by 28 Aug 2025.');
    const rope = book.liftAt('triceps-rope-pushdown')!;
    expect(plain(spotNote(rope, { kg: 20, reps: 22 }, on('2024-06-20'), book.now, 'kg').lines.join(' '))).toMatch(/^Never done by 20 Jun 2024\. First reached 23 Jul 2025, by 20 kg × 33\./);
    for (const lift of book.coast.lifts.slice(0, 6)) for (const day of ['2024-07-01', '2025-05-01', '2026-04-01']) for (const kg of lift.weights) for (const reps of [3, 12, 20]) {
      const lines = plain(spotNote(lift, { kg, reps }, on(day), book.now, 'kg').lines.join(' '));
      if (/Never done|Not matched/.test(lines)) expect(lines).toContain(` by ${plain(date(on(day)))}`);
    }
  });

  it('explains the window of a lift that has no gap yet', () => {
    expect(windowWords({ window: 28, days: 1 } as Parameters<typeof windowWords>[0])).toMatch(/until a second training day/);
    expect(windowWords({ window: 14, days: 2 } as Parameters<typeof windowWords>[0])).toMatch(/twice its usual gap/);
  });

  it('splits a list along the shores in order, with nothing lost', () => {
    for (const n of [1, 2, 5, 19, 24]) for (const count of [1, 2, 4]) {
      const items = Array.from({ length: n }, (_, i) => 10 + (i * 7) % 20);
      const runs = partition(items, x => x, count);
      expect(runs.flat()).toEqual(items);
      expect(runs).toHaveLength(Math.min(n, count));
    }
  });

  it('counts the days of a break as the list of breaks does', () => {
    const gap = book.breaks.find(b => b.days === 45)!;
    expect(breakAt(book.breaks, gap.from)).toBeNull();
    expect(breakAt(book.breaks, endOfDay(gap.from, 1))).toEqual({ day: 1, days: 45, ongoing: false });
    expect(breakAt(book.breaks, endOfDay(gap.from, 44))!.day).toBe(44);
    expect(breakAt(book.breaks, gap.to)).toBeNull();
  });

  it('keeps an address date inside the history', () => {
    expect(momentOf(book, '1999-01-01')).toBe(endOfDay(book.coast.firstT));
    expect(momentOf(book, '2999-01-01')).toBe(book.now);
    expect(momentOf(book, 'nonsense')).toBe(book.now);
    expect(isoDay(momentOf(book, '2025-11-10'))).toBe('2025-11-10');
  });

  it('labels short and long timelines without crowding', () => {
    const from = new Date(2020, 4, 3).getTime();
    expect(ticks(from, from + 20 * 86_400_000)).toEqual([]);
    for (const days of [60, 150, 300, 900, 2400, 9000]) {
      const found = ticks(from, from + days * 86_400_000);
      expect(found.length).toBeGreaterThan(0);
      expect(found.length).toBeLessThanOrEqual(9);
      expect(found[0]!.t).toBeGreaterThan(from);
    }
    expect(ticks(from, from + 300 * 86_400_000).map(k => k.label)).toEqual(['Jul', 'Oct', '2021']);
  });
});

describe('hidden sets', () => {
  it('leave the map, are kept, and come back', () => {
    const book = bookOf('typos');
    const lift = book.coast.lifts.find(l => l.suspects.length > 0)!;
    const [typo] = book.suspects(lift);
    book.hide(typo!, true);
    expect(book.lift(lift.key)!.marks).toHaveLength(lift.marks.length - 1);
    expect(book.lift(lift.key)!.suspects).toHaveLength(0);
    const again = bookOf('typos');
    expect(again.hiddenMarks()).toEqual([{ title: lift.title, mark: typo }]);
    again.hide(typo!, false);
    expect(again.lift(lift.key)!.marks).toHaveLength(lift.marks.length);
    again.keep(typo!);
    expect(again.suspects(again.lift(lift.key)!)).toEqual([]);
  });
  it('are not lost when another tab hides one too', () => {
    const [one, two] = [bookOf('sixHundred'), bookOf('sixHundred')];
    const [a, b] = [one.coast.lifts[0]!.marks[0]!, two.coast.lifts[1]!.marks[0]!];
    one.hide(a, true);
    two.hide(b, true);
    expect(bookOf('sixHundred').hidden).toEqual([engine.markId(a), engine.markId(b)]);
    expect(one.reread()).toBe(true);
    expect(one.hidden).toHaveLength(2);
    expect(one.reread()).toBe(false);
  });
  it('give the true reason when they were all a lift had', () => {
    const set = (type: 'normal' | 'warmup', kg: number | null, reps: number) => ({ index: 0, type, kg, reps, km: null, sec: null, rpe: null });
    const ex = (title: string, ...sets: ReturnType<typeof set>[]) => ({ title, templateId: title, sets });
    const workouts: Workout[] = [{ id: 'w', title: 'A', start: '2026-12-20T10:00:00Z', end: '2026-12-20T11:00:00Z', exercises: [ex('Curl', set('normal', 20, 10)), ex('Row', set('warmup', 60, 5)), ex('Empty')] }];
    const book = new Book(workouts, { sample: false, username: 'ann', clock: FIXTURE_NOW, syncedAt: FIXTURE_NOW });
    const lift = book.liftAt('curl')!;
    book.hide(lift.marks[0]!, true);
    expect(book.liftAt('curl')).toBeNull();
    expect(book.hiddenLiftAt('curl')).toBe(lift);
    expect(Object.fromEntries(book.notMapped.map(n => [n.title, n.reason]))).toEqual({ Curl: 'hidden', Row: 'warm-ups', Empty: 'no-sets' });
  });
  it('belong to one account, and expire with the saved history', () => {
    saveHidden(false, { account: 'ann', at: 1000, hidden: ['x'], kept: [] });
    expect(lastAccount()).toBe('ann');
    expect(loadHidden(false, 'ann', 1000 + KEEP_MS, null).hidden).toEqual(['x']);
    expect(loadHidden(false, 'ann', 1001 + KEEP_MS, null).hidden).toEqual([]);
    expect(loadHidden(false, 'bob', 1000, null).hidden).toEqual([]);
    saveHidden(true, { account: null, at: 0, hidden: ['y'], kept: [] });
    clearHidden();
    expect(lastAccount()).toBeNull();
    expect(stored.size).toBe(0);
  });
  it('count the 30 days from the last sync, not from each opening', () => {
    saveHidden(false, { account: 'ann', at: 1000, hidden: ['x'], kept: [] });
    expect(loadHidden(false, 'ann', 1000 + KEEP_MS / 2, null).at).toBe(1000);
    expect(loadHidden(false, 'ann', 1000 + KEEP_MS / 2, 5000).at).toBe(5000);
    expireHidden(1000 + KEEP_MS);
    expect(lastAccount()).toBe('ann');
    expireHidden(1001 + KEEP_MS);
    expect(stored.size).toBe(0);
  });
  it('survive storage that is blocked or damaged', () => {
    stored.set('hwm.sets', '{"at":"no"}');
    expect(loadHidden(false, 'ann', 0, null).hidden).toEqual([]);
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
    expect(bookOf('oneWorkout').coast.workouts).toBe(1);
  });
});

describe('every kind of history opens', () => {
  it.each(Object.keys(lifters) as LifterName[])('%s', name => {
    const book = bookOf(name);
    expect(book.sessions).toHaveLength(book.workouts.length);
    if (!book.hasTimeline) return;
    const line = book.tideLine(null);
    expect(line.length).toBeGreaterThan(1);
    expect(line.every(p => p.covered <= p.reached)).toBe(true);
  });
});

it('finds lifts by any words in any order, ignoring accents', () => {
  expect(matches('Lat Pulldown - Close Grip (Cable)', 'cable lat')).toBe(true);
  expect(matches('De\u0301veloppe\u0301 couche\u0301', 'developpe')).toBe(true);
  expect(matches('Leg Press', 'chest')).toBe(false);
  expect(matches('Leg Press', '  ')).toBe(true);
});
