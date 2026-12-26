import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BRAND } from '../brand';
import { buildCoast, isReached } from '../engine';
import type { Lift, Workout } from '../types';
import { AWKWARD_NAMES, FIXTURE_NOW, lifterNames, lifters } from '../../tests/fixtures/lifters';
import { Sheet, clean } from './draw';
import { blueDays, selectionWords } from './coast';
import { coastFacts, columnOf, dateText, liftFacts, momentFacts, tidelineDates, weightText } from './facts';
import { layout, outlinePath, parseWoff, type Faces } from './fonts';
import { composePoster, describePoster, siteAddress, type PosterKind, type PosterOptions } from './index';
import { momentNotes } from './lift';
import { endsOf } from '../map/frame';
import { canSharePoster, posterFile, sharePoster } from './share';
import { PALETTES, roseNotes, waterKey } from './furniture';

const KINDS: PosterKind[] = ['story', 'square', 'print'];
const DAY = 86_400_000;
let faces: Faces;

const readFont = (file: string) => {
  const bytes = readFileSync(`node_modules/@fontsource/${file}.woff`);
  return parseWoff(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
};
beforeAll(async () => {
  const face = (family: string, style: string) => Promise.all([`latin-${style}`, `latin-ext-${style}`].map(s => readFont(`${family}/files/${family}-${s}`)));
  faces = {
    sans: await face('barlow-condensed', '500-normal'),
    bold: await face('barlow-condensed', '700-normal'),
    slant: await face('libre-caslon-text', '400-italic'),
  };
});

const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const sampleCoast = buildCoast(sample);
const END = new Date(2026, 11, 24, 23).getTime();
const liftNamed = (title: string) => sampleCoast.lifts.find(l => l.title === title)!;
const base = (over: Partial<PosterOptions> = {}): PosterOptions => ({ coast: sampleCoast, workouts: sample, t: END, units: 'kg', theme: 'day', ...over });
const desc = (svg: string) => /<desc>(.*?)<\/desc>/s.exec(svg)![1]!;

/** Every tag closed in order, every attribute quoted, no stray ampersand. */
function expectWellFormed(svg: string) {
  const open: string[] = [];
  const rest = svg.replace(/<(\/?)([a-zA-Z]+)((?:\s+[a-zA-Z:-]+="[^"<]*")*)\s*(\/?)>/g, (_, close: string, tag: string, _a: string, self: string) => {
    if (close) expect(open.pop()).toBe(tag);
    else if (!self) open.push(tag);
    return '';
  });
  expect(open).toEqual([]);
  expect(rest).not.toMatch(/[<>]/);
  expect(svg).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#39;)/);
  expect(svg).not.toMatch(/NaN|undefined|Infinity|null/);
}

describe('lettering', () => {
  it('measures and kerns', () => {
    const width = (text: string) => layout(faces.bold, text, 100)!.width;
    expect(width('AV')).toBeLessThan(width('A') + width('V'));
    expect(width('00')).toBeCloseTo(width('0') * 2, 5);
    expect(outlinePath(layout(faces.sans, 'Aé×', 20)!, 20, 0, 0, 1)).toMatch(/^M[-\d.MLQZ ]+Z$/);
  });
  it('covers extended Latin and says so when it cannot draw a script', () => {
    expect(layout(faces.bold, 'Łąć Développé', 20)).not.toBeNull();
    expect(layout(faces.bold, 'ベンチ', 20)).toBeNull();
  });
  it('removes control and direction marks, and lone surrogates', () => {
    expect(clean('a\u0000\u202Eb\ud800 \n c')).toBe('a b\ufffd c');
  });
  it('wraps within the width and marks what it left out', () => {
    const sheet = new Sheet(10, 10, faces, 1);
    for (const text of Object.values(AWKWARD_NAMES)) {
      const lines = sheet.wrap(text, 200, 3, { size: 24, face: 'bold' });
      expect(lines.length).toBeLessThanOrEqual(3);
      for (const line of lines) expect(sheet.measure(line, { size: 24, face: 'bold' })).toBeLessThanOrEqual(200);
    }
    expect(sheet.wrap(AWKWARD_NAMES.long, 200, 3, { size: 24 }).at(-1)).toMatch(/\u2026$/);
  });
});

describe('sheets', () => {
  const sizes = { story: [1080, 1920], square: [1080, 1080], print: [2970, 4200] } as const;
  it.each(KINDS)('%s has the right size, for both designs and both themes', kind => {
    for (const theme of ['day', 'night'] as const) {
      for (const lift of [undefined, liftNamed('Lat Pulldown (Cable)')]) {
        const svg = composePoster(faces, kind, base({ theme, lift }), 'chart.example');
        expectWellFormed(svg);
        expect(svg).toContain(`viewBox="0 0 ${sizes[kind].join(' ')}"`);
        if (kind === 'print') expect(svg).toContain('width="297mm" height="420mm"');
        // Latin lettering is outlines only, and nothing is fetched from anywhere.
        expect(svg).not.toMatch(/<text|<image|font-face|href=/);
        expect(svg.replace('http://www.w3.org/2000/svg', '')).not.toContain('http');
        expect(svg.length).toBeLessThan(kind === 'print' ? 2_000_000 : 1_500_000);
      }
    }
  });

  it('is the same every time', () => {
    expect(composePoster(faces, 'story', base(), 'a')).toBe(composePoster(faces, 'story', base(), 'a'));
  });

  it('changes with address, caption, units and theme', () => {
    const lift = liftNamed('Lat Pulldown (Cable)');
    const plain = composePoster(faces, 'square', base({ lift }), '');
    for (const other of [
      composePoster(faces, 'square', base({ lift }), 'chart.example'),
      composePoster(faces, 'square', base({ lift, caption: 'Three winters' }), ''),
      composePoster(faces, 'square', base({ lift, units: 'lb' }), ''),
      composePoster(faces, 'square', base({ lift, theme: 'night' }), ''),
    ]) expect(other).not.toBe(plain);
    expect(BRAND.fullName).toBe('High Water Mark for Hevy');
  });

  it.each(lifterNames)('draws every kind for %s, now and part way through', name => {
    const workouts = lifters[name]();
    const coast = buildCoast(workouts);
    const times = [FIXTURE_NOW, coast.firstT + (coast.lastT - coast.firstT) / 2, coast.firstT - DAY];
    for (const kind of KINDS) {
      for (const t of times) {
        for (const lift of [undefined, coast.lifts[0], coast.lifts.at(-1)]) {
          expectWellFormed(composePoster(faces, kind, { coast, workouts, lift, t, units: 'lb', theme: 'night', caption: '<script>&' }, ''));
        }
      }
    }
  }, 60_000);

  it('escapes names in scripts the lettering does not have', () => {
    const title = '<b onload="x">ベンチ</b> & co';
    const lift: Lift = { ...liftNamed('Lat Pulldown (Cable)'), title };
    const svg = composePoster(faces, 'story', base({ lift }), '');
    expectWellFormed(svg);
    expect(svg).toContain('&lt;b');
    expect(svg).toContain('<text ');
    expect(svg).not.toContain('<b ');
  });
});

describe('numbers', () => {
  const working = (title: string, t: number) => sample
    .filter(w => Date.parse(w.start) <= t)
    .flatMap(w => w.exercises.filter(e => e.title === title).flatMap(e => e.sets.map(s => ({ ...s, t: Date.parse(w.start) }))))
    .filter(s => s.type !== 'warmup' && s.kg && s.reps);

  it.each(['Lat Pulldown (Cable)', 'Leg Press (Machine)', 'Preacher Curl (Machine)'])('counts %s straight from the workouts', title => {
    const lift = liftNamed(title);
    for (const t of [END, new Date(2025, 10, 20, 12).getTime()]) {
      const facts = liftFacts(lift, sampleCoast, t)!;
      const sets = working(title, t);
      expect(facts.soundings.reduce((n, s) => n + s.sets, 0)).toBe(sets.length);
      for (const s of facts.soundings) {
        expect(s.sets).toBe(sets.filter(x => x.reps === s.reps && columnOf(lift.weights, x.kg!) === s.column).length);
        expect(s.wet).toBe(s.reps <= facts.tide[s.column]!);
      }
      const recent = sets.filter(s => s.t > t - facts.window * DAY);
      lift.weights.forEach((kg, i) => {
        const most = (list: typeof sets) => Math.max(0, ...list.filter(s => s.kg! + 0.05 >= kg).map(s => s.reps!));
        expect(facts.mark[i]).toBe(most(sets));
        expect(facts.tide[i]).toBe(most(recent));
      });
      const total = (heights: number[]) => heights.reduce((a, b) => a + b, 0);
      expect(facts.coverage).toEqual({ covered: total(facts.tide), reached: total(facts.mark) });
      expect(facts.lastT).toBe(Math.max(...sets.map(s => s.t)));
      expect(facts.days).toBe(new Set(sets.map(s => new Date(s.t).toDateString())).size);
      // Each corner carries the date of the first set that matched or beat it.
      for (const c of facts.corners) {
        expect(c.t).toBe(Math.min(...sets.filter(s => s.kg! + 0.05 >= c.corner.kg && s.reps! >= c.corner.reps).map(s => s.t)));
        expect(isReached(lift.edge, c.corner.kg, c.corner.reps)).toBe(true);
      }
    }
  });

  it('reads the break: no lift trained lately, day 34 of 45', () => {
    const t = new Date(2025, 10, 20, 12).getTime();
    const facts = coastFacts(sampleCoast, sample, t, 20);
    expect(facts.wetAnywhere).toBe(0);
    expect(facts.pause).toMatchObject({ day: 34, days: 45, ongoing: false });
    expect(facts.workouts).toBe(sample.filter(w => Date.parse(w.start) <= t).length);
    const svg = composePoster(faces, 'story', base({ t, showBreaks: true }), '');
    expect(svg).toContain(`<title>45-day\u00a0break, ${dateText(t)}</title>`);
    expect(desc(svg)).toContain('. 0 trained lately.');
  });

  it('never says a break is over before the lifter is back', () => {
    const last = sampleCoast.lastT;
    expect(coastFacts(sampleCoast, sample, last + 40 * DAY, 20).pause).toMatchObject({ day: 40, days: 40, ongoing: true });
    // A running count of days off is not a headline.
    const words = describePoster('story', base({ t: last + 40 * DAY }));
    expect(words).toContain('20\u00a0lifts');
    expect(words).not.toMatch(/break|\bdry\b/);
    expect(coastFacts(sampleCoast, sample, last, 20).pause).toBeNull();
  });

  it('puts retired lifts last and keeps the most trained first', () => {
    const { shown, mapped } = coastFacts(sampleCoast, sample, END, 36);
    expect(shown).toHaveLength(36);
    expect(mapped).toBe(58);
    const states = shown.map(f => f.state === 'retired');
    expect(states.indexOf(true)).toBe(states.lastIndexOf(false) + 1);
    const current = shown.filter(f => f.state !== 'retired').map(f => f.days);
    expect(current).toEqual([...current].sort((a, b) => b - a));
  });

  it('calls nothing new ground in the first three training days', () => {
    const workouts = lifters.fiveWorkouts();
    const coast = buildCoast(workouts);
    for (const lift of coast.lifts) {
      const facts = liftFacts(lift, coast, FIXTURE_NOW)!;
      expect(facts.days).toBeLessThanOrEqual(3);
      expect([facts.newGround.size, facts.latest]).toEqual([0, null]);
    }
  });

  it('writes weights the way plates are marked', () => {
    expect(weightText(61.23497, 'lb')).toBe('135');
    expect(weightText(1.13398, 'lb')).toBe('2.5');
    expect(weightText(61.235, 'kg')).toBe('61.2');
    expect([1.25, 22.5, 100].map(kg => weightText(kg, 'kg'))).toEqual(['1.25', '22.5', '100']);
  });

  it('dates old lines by year end, or by month end in a first year', () => {
    const labels = (from: number, to: number, limit = 3) => tidelineDates(from, to, limit).map(d => d.label);
    expect(labels(new Date(2020, 5, 1).getTime(), END, 3)).toEqual(['End of 2023', 'End of 2024', 'End of 2025']);
    expect(labels(new Date(2026, 0, 10).getTime(), new Date(2026, 8, 10).getTime())).toEqual(['End of May 2026']);
    expect(labels(END - 20 * DAY, END)).toEqual([]);
  });
});

describe('what the all-lifts sheet says about its choice', () => {
  const words = (shown: string[], mapped: number, retired: number) =>
    selectionWords({ shown: shown.map(state => ({ state })) as never, mapped, retired }).replaceAll('\u00a0', ' ');
  const some = (n: number, state: string) => Array<string>(n).fill(state);

  it('names the lifts it holds, and those it leaves out', () => {
    expect(words(some(6, 'active'), 6, 0)).toBe('');
    expect(words(some(10, 'active'), 23, 0)).toBe('The 10 most trained of 23 lifts in use.');
    expect(words(some(10, 'active'), 58, 39)).toBe('The 10 most trained of 19 lifts in use. 39 retired lifts are not shown.');
    expect(words([...some(19, 'active'), 'retired'], 58, 39)).toBe('All 19 lifts in use and the most trained of 39 retired lifts.');
    expect(words([...some(5, 'resting'), 'retired', 'retired'], 8, 2)).toBe('The 5 most trained of 6 lifts in use and all 2 retired lifts.');
  });

  it('says that lifts were trained lately only of the ones it holds', () => {
    const lately = (shown: string[], mapped: number, retired: number) =>
      selectionWords({ shown: shown.map(state => ({ state })) as never, mapped, retired }, true).replaceAll('\u00a0', ' ');
    expect(lately(some(10, 'active'), 58, 39)).toBe('The 10 most trained of 19 lifts in use, all trained lately. 39 retired lifts are not shown.');
    const words = drawnOn('square', base({})).words.join(' ');
    expect(words).toContain('The 10 most trained of 19 lifts in use, all trained lately. 39 retired lifts are not shown.');
    expect(words).not.toContain('All were trained lately');
  });

  it('explains the thick line, and names new ground only beside the rose, which is all that has its colour', () => {
    for (const kind of KINDS) {
      const { words } = drawnOn(kind, base({}));
      expect(words).toContain('Best so far');
      expect(words).not.toContain('New ground');
      expect(words).toContain('In colour: new ground');
    }
  });

  it.each([10, 20, 36])('is true of the sample with room for %i', limit => {
    const facts = coastFacts(sampleCoast, sample, END, limit);
    const all = sampleCoast.lifts.map(l => liftFacts(l, sampleCoast, END)!);
    const most = (state: boolean, n: number) => all.filter(f => (f.state === 'retired') === state).sort((a, b) => b.days - a.days).slice(0, n).map(f => f.days);
    const [gone, kept] = [true, false].map(r => facts.shown.filter(f => (f.state === 'retired') === r).map(f => f.days)) as [number[], number[]];
    expect(gone).toEqual(most(true, gone.length));
    expect(kept).toEqual(most(false, kept.length));
    expect(facts.retired).toBe(all.filter(f => f.state === 'retired').length);
  });
});

describe('a moment', () => {
  const rope = liftNamed('Triceps Rope Pushdown');
  const moment = { workoutId: 'sample-0591', set: { kg: 40, reps: 20 } };
  const plain = (text: string) => text.replaceAll('\u00a0', ' ');

  it('says what was new, and what stood before it', () => {
    const facts = momentFacts(rope, moment)!;
    expect(facts).toMatchObject({ kind: 'new', corner: { kg: 40, reps: 20 }, gained: 3, previous: { corner: { kg: 40, reps: 17 }, sameWeight: true } });
    expect(momentNotes(facts, 'kg').map(plain)).toEqual([
      'Never done before 21 Dec 2026.', 'Until then the most at 40 kg or heavier was 17 reps, set on 14 Dec 2026.',
    ]);
  });

  it('is charted as of its own session, whatever date is asked for', () => {
    const at = (t: number) => composePoster(faces, 'story', base({ lift: rope, moment, t }), '');
    expect(at(END)).toBe(at(END - 400 * DAY));
    expect(at(END)).toContain('<title>Triceps Rope Pushdown, 40\u00a0kg\u00a0\u00d7\u00a020, 21\u00a0Dec\u00a02026</title>');
  });

  it('falls back to the chart of the lift when the session has no set of it', () => {
    expect(composePoster(faces, 'square', base({ lift: rope, moment: { workoutId: 'none' } }), '')).toBe(composePoster(faces, 'square', base({ lift: rope }), ''));
  });

  it('tells the truth about every set of every lift in the sample', () => {
    const kinds = new Set<string>();
    for (const lift of sampleCoast.lifts) {
      for (const workoutId of new Set(lift.marks.map(m => m.workoutId))) {
        const { t } = lift.marks.find(m => m.workoutId === workoutId)!;
        const before = lift.marks.filter(m => m.t < t || (m.t === t && m.workoutId < workoutId));
        const days = new Set(before.map(m => new Date(m.t).toDateString()));
        days.delete(new Date(t).toDateString());
        for (const set of lift.marks.filter(m => m.workoutId === workoutId)) {
          const facts = momentFacts(lift, { workoutId, set })!;
          kinds.add(facts.kind);
          const asHeavy = before.filter(m => m.kg + 0.05 >= set.kg);
          const most = Math.max(0, ...asHeavy.map(m => m.reps));
          expect(facts.corner.reps).toBe(set.reps);
          expect(facts.day).toBe(days.size + 1);
          expect(facts.kind === 'charting').toBe(days.size < 3);
          if (facts.kind === 'new') expect(set.reps).toBeGreaterThan(most);
          if (facts.kind === 'level') expect(set.reps).toBe(most);
          if (facts.kind === 'inside') expect(set.reps).toBeLessThanOrEqual(most);
          if (most) expect(facts.previous).toMatchObject({ corner: { reps: most }, t: Math.min(...asHeavy.filter(m => m.reps === most).map(m => m.t)) });
          if (facts.kind === 'level' || facts.kind === 'inside') expect(facts.first.t).toBe(Math.min(...asHeavy.filter(m => m.reps >= set.reps).map(m => m.t)));
        }
      }
    }
    expect([...kinds].sort()).toEqual(['charting', 'inside', 'level', 'new']);
  }, 30_000);

  it('uses the accent for new ground only', () => {
    const accent = '#A80F62';
    const sheet = (workoutId: string, lift = rope) => composePoster(faces, 'story', base({ lift, moment: { workoutId } }), '');
    expect(sheet('sample-0591')).toContain(accent);
    let quiet = 0;
    for (const id of new Set(rope.marks.map(m => m.workoutId))) {
      if (momentFacts(rope, { workoutId: id })!.kind === 'new' || quiet > 5) continue;
      quiet++;
      expect(sheet(id)).not.toContain(accent);
    }
    expect(quiet).toBeGreaterThan(5);
  });

  it('leads an early session with its heaviest set, as the page does', () => {
    let early = 0;
    for (const lift of sampleCoast.lifts) for (const workoutId of new Set(lift.marks.map(m => m.workoutId))) {
      const { kind, corner } = momentFacts(lift, { workoutId })!;
      if (kind !== 'charting') continue;
      early++;
      const sets = lift.marks.filter(m => m.workoutId === workoutId);
      const kg = Math.max(...sets.map(m => m.kg));
      expect(corner).toEqual({ kg, reps: Math.max(...sets.filter(m => m.kg === kg).map(m => m.reps)) });
    }
    expect(early).toBeGreaterThan(50);
    const lat = momentFacts(liftNamed('Lat Pulldown (Cable)'), { workoutId: 'sample-0001' })!;
    expect(lat.corner).toEqual({ kg: 35, reps: 10 });
    expect(momentNotes(lat, 'kg').map(plain)).toEqual(['The first day of this lift on the map.']);
  });

  it('never leads with a drop set when a heavier normal set was a first too', () => {
    const set = (kg: number, reps: number, type: 'normal' | 'dropset' = 'normal') => ({ index: 0, type, kg, reps, km: null, sec: null, rpe: null });
    const day = (n: number, ...sets: ReturnType<typeof set>[]): Workout => ({ id: `w${n}`, title: 'Pull', start: new Date(2026, 10, n, 10).toISOString(), end: new Date(2026, 10, n, 11).toISOString(), exercises: [{ title: 'Deadlift', templateId: null, sets }] });
    const lift = buildCoast([day(1, set(85, 3)), day(8, set(85, 3)), day(15, set(85, 3)), day(22, set(85, 4), set(65, 10, 'dropset'))]).lifts[0]!;
    expect(momentFacts(lift, { workoutId: 'w22' })).toMatchObject({ kind: 'new', corner: { kg: 85, reps: 4 } });
    // On the second and third day the poster compares, and calls nothing new ground.
    expect(momentNotes(momentFacts(lift, { workoutId: 'w8' })!, 'kg').map(plain)).toEqual(['The second day of this lift on the map.']);
  });

  it.each(lifterNames)('draws the last session of %s', name => {
    const workouts = lifters[name]();
    const coast = buildCoast(workouts);
    for (const lift of coast.lifts.slice(0, 4)) {
      for (const kind of KINDS) expectWellFormed(composePoster(faces, kind, { coast, workouts, lift, moment: { workoutId: lift.marks.at(-1)!.workoutId }, t: FIXTURE_NOW, units: 'lb', theme: 'day', caption: '<b>&' }, ''));
    }
  }, 60_000);
});

describe('breaks in training', () => {
  const AWAY = new Date(2025, 10, 20, 12).getTime();
  const lat = liftNamed('Lat Pulldown (Cable)');
  const rope = liftNamed('Triceps Rope Pushdown');
  const pictures: [string, Partial<PosterOptions>][] = [
    ['one lift', { lift: lat }], ['one lift inside a break', { lift: lat, t: AWAY }],
    ['one session', { lift: rope, moment: { workoutId: 'sample-0591', set: { kg: 40, reps: 20 } } }],
    ['all lifts', {}], ['all lifts inside a break', { t: AWAY }],
  ];
  const everything = (kind: PosterKind, options: PosterOptions) =>
    [...drawnOn(kind, options).words, composePoster(faces, kind, options, '').match(/<title>.*?<\/desc>/s)![0], describePoster(kind, options)].join(' ').replaceAll('\u00a0', ' ');

  it.each(pictures)('are on no poster of %s unless asked for', (_, over) => {
    for (const kind of KINDS) {
      expect(everything(kind, base(over))).not.toMatch(/-day break|\bbreaks?\b|Day \d+ of/i);
      expect(everything(kind, base({ ...over, showBreaks: true }))).toContain('-day break');
    }
  });

  it('leave the usual heading for a date inside one', () => {
    const words = everything('story', base({ t: AWAY }));
    expect(words).toContain('A chart of');
    expect(words).toContain('20 lifts, 20 Nov 2025');
    expect(words).toContain('Last workout 17 Oct 2025.');
  });
});

describe('the key', () => {
  it('shows the blue in every shade of the water, on every shape and both charts', () => {
    for (const theme of ['day', 'night'] as const) {
      const [entry] = waterKey(PALETTES[theme], 'Matched', true);
      expect(entry!.shades).toHaveLength(6);
      expect([entry!.shades![0], entry!.shades!.at(-1)]).toEqual([PALETTES[theme].water.toLowerCase(), PALETTES[theme].deep.toLowerCase()]);
      for (const kind of KINDS) for (const lift of [undefined, liftNamed('Lat Pulldown (Cable)')]) {
        const svg = composePoster(faces, kind, base({ theme, lift }), '');
        for (const shade of entry!.shades!) expect(svg).toMatch(new RegExp(`<rect [^>]*fill="${shade}"`));
      }
    }
  });

  it('counts the days of blue over the lifts that have any', () => {
    expect(blueDays([])).toBe('');
    expect(blueDays([{ tide: [0], window: 28 }])).toBe('');
    expect(blueDays([{ tide: [5], window: 14 }, { tide: [0], window: 28 }])).toBe('14');
    expect(blueDays([{ tide: [5], window: 14 }, { tide: [3], window: 21 }])).toBe('14 to 21');
    for (const t of [END, new Date(2026, 5, 1, 12).getTime(), new Date(2024, 8, 21, 12).getTime()]) expect(blueDays(coastFacts(sampleCoast, sample, t, 36).shown)).toBe('14');
  });

  it('dates the window, because a poster is read later', () => {
    expect(describePoster('story', base({ lift: liftNamed('Lat Pulldown (Cable)') }))).toContain('matched in the 14\u00a0days to 24\u00a0Dec\u00a02026.');
  });
});

/** Everything written and drawn on one sheet, caught on its way to the file. */
function drawnOn(kind: PosterKind, options: PosterOptions) {
  const texts: { text: string; x: number; y: number; size: number; upright: boolean; centred: boolean; width: number }[] = [];
  const paths: { d: string; attributes: Record<string, string | number | undefined> }[] = [];
  const [text, path] = [Sheet.prototype.text, Sheet.prototype.path];
  vi.spyOn(Sheet.prototype, 'text').mockImplementation(function (this: Sheet, words, x, y, o) {
    const width = text.call(this, words, x, y, o);
    texts.push({ text: words.replaceAll('\u00a0', ' '), x, y, size: o.size, upright: o.rotate === -90, centred: o.anchor === 'middle', width });
    return width;
  });
  vi.spyOn(Sheet.prototype, 'path').mockImplementation(function (this: Sheet, d, attributes) {
    paths.push({ d, attributes });
    path.call(this, d, attributes);
  });
  composePoster(faces, kind, options, '');
  vi.restoreAllMocks();
  // The strip at the foot has a thick line too, but only the chart's is cut to rounded corners.
  const rounded = (d: string) => d.includes('Q') && !d.endsWith('Z');
  const lines = paths.filter(p => rounded(p.d) && p.attributes['stroke-dasharray']).map(p => p.d);
  const thick = paths.filter(p => rounded(p.d) && !p.attributes['stroke-dasharray'] && p.attributes.stroke === PALETTES.day.ink).at(-1)?.d ?? '';
  return { texts, lines, thick, words: texts.map(t => t.text) };
}
type Written = ReturnType<typeof drawnOn>;
/** The names on the chart. The strip below it writes years too, but starts them at their day. */
const namesOn = ({ texts }: Written) => texts.filter(t => t.centred && /^(Ends? of )?([A-Z][a-z]{2} )?\d{4}( (and|to) \d{4})?$/.test(t.text));

/** Corners of a line, in order. */
const pointsOf = (d: string) => [...d.matchAll(/[MLQ ](-?[\d.]+) (-?[\d.]+)(?=[LQ ]|$)/g)].map(m => [Number(m[1]), Number(m[2])] as const);
const boxOf = (t: Written['texts'][number]) => (t.upright
  ? { x: t.x - t.size * 0.7, y: t.y - t.width / 2, w: t.size * 0.7, h: t.width }
  : { x: t.x - t.width / 2, y: t.y - t.size * 0.7, w: t.width, h: t.size * 0.7 });
function runsThrough(d: string, box: { x: number; y: number; w: number; h: number }): boolean {
  const points = pointsOf(d);
  return points.slice(1).some(([x, y], i) => {
    const [px, py] = points[i]!;
    return Math.min(x, px) < box.x + box.w && Math.max(x, px) > box.x && Math.min(y, py) < box.y + box.h && Math.max(y, py) > box.y;
  });
}

describe('a lift poster that explains itself', () => {
  const REAR = 'Rear Delt Reverse Fly (Machine)';
  const byHand = (title: string) => sample.flatMap(w => w.exercises.filter(e => e.title === title).flatMap(e => e.sets))
    .filter(s => s.type !== 'warmup' && s.kg && s.reps) as { kg: number; reps: number }[];

  it('names the real sets at both ends and one real count on every lift, and says nothing else about them', () => {
    for (const lift of sampleCoast.lifts) {
      const sets = byHand(lift.title);
      const { words } = drawnOn('print', base({ lift }));
      const heaviest = Math.max(...sets.map(s => s.kg));
      const reps = Math.max(...sets.map(s => s.reps));
      const line = /(?:Heaviest|Best) [\d.]+ kg × \d+.*?\.(?= [A-Z0-9])(?: Most reps [\d.]+ kg × \d+\.)?/.exec(words.join(' '))![0];
      const best = [...line.matchAll(/([\d.]+) kg × (\d+)/g)].map(m => [Number(m[1]), Number(m[2])]);
      expect(best[0], lift.title).toEqual([heaviest, Math.max(...sets.filter(s => s.kg === heaviest).map(s => s.reps))]);
      expect(best.at(-1), lift.title).toEqual([Math.max(...sets.filter(s => s.reps === reps).map(s => s.kg)), reps]);
      for (const [kg, n] of best) expect(sets.some(s => s.kg === kg && s.reps === n), lift.title).toBe(true);
      const counted = words.find(w => /^sets? logged at/.test(w));
      if (!counted) { expect(words).toContain('Sets logged, bigger dot for more'); continue; }
      const [, kg, n] = /at ([\d.]+) kg × (\d+)$/.exec(counted)!;
      const same = sets.filter(s => Math.abs(s.kg - Number(kg)) < 0.06 && s.reps === Number(n)).length;
      expect(words[words.indexOf(counted) - 1], lift.title).toBe(String(same));
      expect(counted.startsWith(same === 1 ? 'set logged' : 'sets logged')).toBe(true);
    }
  });

  it.each(KINDS)('%s: every dashed line has a name of its own, and none stands on the thick line', kind => {
    let named = 0;
    for (const lift of sampleCoast.lifts) {
      const sheet = drawnOn(kind, base({ lift }));
      const names = namesOn(sheet);
      // Every line passes one of the names, and there is no name without a line.
      for (const d of sheet.lines) expect(names.some(name => runsThrough(d, boxOf(name))), lift.title).toBe(true);
      for (const name of names) {
        named++;
        const box = boxOf(name);
        expect(runsThrough(sheet.thick, box), `${lift.title}: ${name.text}`).toBe(false);
        // The name stands on a dashed line, which is cut out behind it.
        expect(sheet.lines.some(d => runsThrough(d, box)), `${lift.title}: ${name.text}`).toBe(true);
      }
      expect(sheet.words.some(w => w.startsWith('Best at ')), lift.title).toBe(sheet.lines.length > 0);
    }
    expect(named).toBeGreaterThan(10);
  }, 60_000);

  it('dates one line for two years in full', () => {
    const { words, lines } = drawnOn('print', base({ lift: liftNamed('Lat Pulldown - Close Grip (Cable)') }));
    if (lines.length === 1) expect(words).toContain('Best at the ends of 2024 and 2025');
    expect(words.join(' ')).not.toMatch(/end of End/i);
  });

  it('puts both year ends of the Rear Delt square on their own lines', () => {
    const sheet = drawnOn('square', base({ lift: liftNamed(REAR) }));
    expect(sheet.lines).toHaveLength(2);
    expect(namesOn(sheet).map(t => t.text).sort()).toEqual([endsOf([2024]), endsOf([2025])]);
  });

  it('writes "never done" on the open ground, or else keeps it in the key', () => {
    for (const kind of KINDS) for (const lift of sampleCoast.lifts) {
      const { words } = drawnOn(kind, base({ lift }));
      expect(words.filter(w => w.toLowerCase() === 'never done'), `${kind} ${lift.title}`).toHaveLength(1);
    }
  }, 60_000);

  it('replaces the training days on the square, and stands above them elsewhere', () => {
    const at = (kind: PosterKind) => drawnOn(kind, base({ lift: liftNamed(REAR) })).words;
    expect(at('square')).toContain('Heaviest 50 kg × 12. Most reps 30 kg × 30.');
    expect(at('square').join()).not.toContain('training days');
    const print = at('print');
    expect(print.findIndex(w => w.startsWith('Heaviest 50 kg'))).toBe(print.findIndex(w => w.startsWith('221 training days')) - 1);
  });

  it('shows new ground as an area on a session poster, and as a ring on a lift poster', () => {
    const lift = liftNamed('Triceps Rope Pushdown');
    const session = drawnOn('story', base({ lift, moment: { workoutId: 'sample-0591' } })).words;
    expect(session).toContain('New this session');
    expect(session).not.toContain('Latest new ground');
    expect(drawnOn('story', base({ lift })).words).toContain('Latest new ground');
  });

  it('warns beside the latest new ground too when that may be a typo', () => {
    const day = (d: number, sets: [number, number][]): Workout => ({
      id: `d${d}`, title: 'Legs', start: new Date(2026, 11, d, 12).toISOString(), end: new Date(2026, 11, d, 13).toISOString(),
      exercises: [{ title: 'Leg Press', templateId: null, sets: sets.map(([kg, reps], index) => ({ index, type: 'normal', kg, reps, km: null, sec: null, rpe: null })) }],
    });
    const workouts = [...[1, 3, 5, 7, 9].map(d => day(d, [[100, 10], [100, 9], [100, 8]])), day(24, [[200, 10]])];
    const coast = buildCoast(workouts);
    const lift = coast.lifts[0]!;
    const at = (typos: typeof lift.suspects) => drawnOn('story', { coast, workouts, lift, t: END, units: 'kg', theme: 'day', summary: { typos } }).words.join(' ');
    expect(lift.suspects).toHaveLength(1);
    expect(at(lift.suspects)).toContain('Latest new ground: 200 kg × 10, 24 Dec 2026 (possible typo)');
    expect(at([])).not.toContain('typo');
  });

  it('does not call a lift retired that goes on without a weight', () => {
    const workouts = lifters.sometimesWeighted();
    const coast = buildCoast(workouts);
    const lift = coast.lifts.find(l => l.title === 'Pull Up')!;
    const words = drawnOn('print', { coast, workouts, lift, t: FIXTURE_NOW, units: 'kg', theme: 'day', summary: { unweighted: true } }).words.join(' ');
    expect(words).toMatch(/training days with weight/);
    expect(words).not.toMatch(/[Rr]etired/);
  });

  it('says from which year its dashed lines are when older ones are left out', () => {
    const workouts = [2021, 2022, 2023, 2024, 2025, 2026].flatMap((year, i) => [1, 2, 3].map((d): Workout => ({
      id: `${year}-${d}`, title: 'Push', start: new Date(year, 10, d, 12).toISOString(), end: new Date(year, 10, d, 13).toISOString(),
      exercises: [{ title: 'Bench Press', templateId: null, sets: [{ index: 0, type: 'normal', kg: 50 + 5 * i, reps: 8, km: null, sec: null, rpe: null }] }],
    })));
    const coast = buildCoast(workouts);
    const at = (kind: PosterKind) => drawnOn(kind, { coast, workouts, lift: coast.lifts[0]!, t: END, units: 'kg', theme: 'day' }).words;
    expect(at('story')).toContain('Best at each year end since 2023');
    expect(at('square')).toContain('Best at each year end since 2024');
    expect(at('print')).toContain('Best at each year end since 2022');
  });

  it('says that a best set may be a typo, or that sets without a weight are left out', () => {
    const workouts = lifters.typos();
    const coast = buildCoast(workouts);
    const lift = coast.lifts.find(l => l.suspects.length > 0)!;
    const at = (summary?: PosterOptions['summary']) => drawnOn('print', { coast, workouts, lift, t: FIXTURE_NOW, units: 'kg', theme: 'day', summary }).words.join(' ');
    expect(at({ typos: lift.suspects })).toContain('(possible typo)');
    expect(at()).not.toContain('(possible typo)');
    expect(at({ unweighted: true })).toContain('Most reps with weight');
  });
});

describe('the coast poster', () => {
  it('says how to read it, but not of a single lift', () => {
    const rule = 'Each stretch is one lift. Further from the middle bar means more reps.';
    for (const kind of KINDS) expect(drawnOn(kind, base()).words.join(' ')).toContain(rule);
    const one = { ...sampleCoast, lifts: sampleCoast.lifts.slice(0, 1) };
    expect(drawnOn('print', base({ coast: one })).words.join(' ')).not.toContain('middle bar');
  });
});

describe('a first day', () => {
  const workouts = lifters.oneWorkout();
  const coast = buildCoast(workouts);
  const lift = coast.lifts[0]!;
  const { workoutId, t } = lift.marks[0]!;

  it('says what happened, without the rules of the app', () => {
    const words = describePoster('story', { coast, workouts, lift, moment: { workoutId }, t, units: 'kg', theme: 'day' });
    expect(words).toContain('The first day of this lift on the map.');
    expect(words).not.toMatch(/new ground|tide|charting/i);
  });

  it('gives the room of the empty record and the one-tick rose to the chart', () => {
    const [ground, high] = [/<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)" fill="#F0D285"/, (svg: string) => Number(ground.exec(svg)![2])] as const;
    for (const kind of KINDS) for (const one of [lift, undefined]) {
      const at = (when: number) => composePoster(faces, kind, { coast, workouts, lift: one, t: when, units: 'kg', theme: 'day' }, '');
      expect(high(at(t))).toBeGreaterThan(high(at(t + 20 * DAY)) + 50);
    }
  });
});

describe('in words', () => {
  it('gives the preview its date, shape, chart and high-water mark', () => {
    const lift = liftNamed('Lat Pulldown (Cable)');
    expect(describePoster('story', base({ lift }))).toMatch(/^Story poster, light chart\. Lat Pulldown \(Cable\), 24\u00a0Dec\u00a02026\. .*High-water mark: .*65 kg for 15 on 11\u00a0Aug\u00a02026/);
    expect(describePoster('print', base({ theme: 'night' }))).toMatch(/^Print poster, night chart\. 36\u00a0lifts, 24\u00a0Dec\u00a02026\. .*trained lately/);
    expect(composePoster(faces, 'story', base({ lift }), '')).toContain('High-water mark: ');
  });

  it('says so when the lift is retired', () => {
    const lift = liftNamed('Shoulder Press (Machine Plates)');
    expect(describePoster('square', base({ lift }))).toContain('Retired. Last done 31\u00a0Aug\u00a02026.');
    const svg = composePoster(faces, 'square', base({ lift }), '');
    expect(svg).toContain('#D9C489');
    expect(svg).not.toContain('#A3BE8C');
  });

  it('explains the rose', () => {
    const notes = (trained: Set<number>, fresh: Set<number>, t: number) => roseNotes(trained, fresh, t).map(n => n.text.replaceAll('\u00a0', ' '));
    const facts = coastFacts(sampleCoast, sample, END, 20);
    expect(notes(facts.trained, facts.newGround, END)).toEqual(['One tick, one training day', 'In colour: new ground', 'Outer ring: 2026. Pointer: 24 Dec']);
    expect(notes(new Set([Math.floor(END / DAY)]), new Set(), END)).toEqual(['One tick, one training day', 'Pointer: 24 Dec 2026']);
  });
});

describe('the address', () => {
  it('comes from the brand, else from the page, and never from a developer machine', () => {
    expect(siteAddress('chart.test', 'other.test')).toBe('chart.test');
    expect(siteAddress('', 'www.other.test')).toBe('other.test');
    for (const host of ['localhost:5173', '127.0.0.1:4173', '192.168.1.4', '10.0.0.2', '[::1]:80', '']) expect(siteAddress('', host)).toBe('');
    for (const host of ['high-water-mark-git-main-someone.vercel.app', 'high-water-mark-a1b2c3d4e-someone.vercel.app']) expect(siteAddress('', host)).toBe('');
    expect(siteAddress('', 'high-water-mark-for-hevy.vercel.app')).toBe('high-water-mark-for-hevy.vercel.app');
  });
  it.runIf(process.env.RELEASE)('is set before release', () => { expect(BRAND.address).not.toBe(''); });
  it('is a bare host, and not a placeholder', () => {
    expect(BRAND.address).toMatch(/^([a-z0-9-]+(\.[a-z0-9-]+)+)?$/);
    expect(BRAND.address).not.toMatch(/\.(example|test|invalid|localhost)$/);
  });
});

describe('handing it over', () => {
  afterEach(() => vi.unstubAllGlobals());
  const png = new Blob(['x'], { type: 'image/png' });
  const lift = liftNamed('Triceps Rope Pushdown');
  const file = () => posterFile(png, 'story', { t: END, units: 'kg' });

  it('names the file by lift, set, day and shape, and never by caption', () => {
    expect(file().name).toBe('all-lifts-2026-12-24-story.png');
    expect(posterFile(png, 'square', base({ lift, caption: 'someone' })).name).toBe('triceps-rope-pushdown-2026-12-24-square.png');
    expect(posterFile(png, 'story', base({ lift, moment: { workoutId: 'sample-0591', set: { kg: 40, reps: 20 } } })).name).toBe('triceps-rope-pushdown-40-kg-x-20-2026-12-21-story.png');
    const named = (title: string) => posterFile(new Blob([], { type: 'image/svg+xml' }), 'print', base({ lift: { ...lift, title } })).name;
    expect(named('../a\\b:c?')).toBe('a-b-c-2026-12-24-print.svg');
    expect(named('ベンチ')).toBe('ベンチ-2026-12-24-print.svg');
    expect(named('???')).toBe('lift-2026-12-24-print.svg');
  });

  function device(share?: () => Promise<void>) {
    const link = { click: vi.fn(), remove: vi.fn(), href: '', download: '' };
    vi.stubGlobal('document', { createElement: () => link, body: { append: vi.fn() } });
    vi.stubGlobal('navigator', share ? { share: vi.fn(share), canShare: () => true } : {});
    vi.stubGlobal('setTimeout', vi.fn());
    return link;
  }
  it('uses the share sheet and passes on the file alone', async () => {
    const link = device(async () => {});
    const f = file();
    expect(await sharePoster(f)).toBe('shared');
    expect(navigator.share).toHaveBeenCalledWith({ files: [f] });
    expect(link.click).not.toHaveBeenCalled();
  });
  it('does nothing more when the person closes the sheet', async () => {
    const link = device(() => Promise.reject(new DOMException('', 'AbortError')));
    expect(await sharePoster(file())).toBe('cancelled');
    expect(link.click).not.toHaveBeenCalled();
  });
  it('downloads without a share sheet, or when it fails', async () => {
    for (const share of [undefined, () => Promise.reject(new DOMException('', 'NotAllowedError'))]) {
      const link = device(share);
      expect(canSharePoster(file())).toBe(!!share);
      expect(await sharePoster(file())).toBe('saved');
      expect(link.click).toHaveBeenCalledOnce();
      expect(link.download).toBe('all-lifts-2026-12-24-story.png');
    }
  });
  it('tells a missing connection apart from a browser that cannot draw', async () => {
    vi.resetModules();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    const { preloadPoster } = await import('./index');
    await expect(preloadPoster()).rejects.toMatchObject({ name: 'NeedsConnection' });
  });
});
