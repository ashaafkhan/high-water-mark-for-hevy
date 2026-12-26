// The posters as they were on 26 Dec 2026, when every break was still drawn without asking. With breaks asked for they must
// come out the same, letter by letter. After an intended change to the drawing, take them again: set WRITE_REFERENCE=1 for one run.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { lifters } from '../../tests/fixtures/lifters';
import { buildCoast } from '../engine';
import type { Workout } from '../types';
import { parseWoff, type Faces } from './fonts';
import { composePoster, describePoster, type PosterKind, type PosterOptions } from './index';

// Dates on a poster are those of the viewer, so the reference is for one time zone.
vi.hoisted(() => { process.env.TZ = 'UTC'; });

const FILE = 'tests/fixtures/poster-reference.json';
const readFont = (file: string) => {
  const bytes = readFileSync(`node_modules/@fontsource/${file}.woff`);
  return parseWoff(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
};
const face = (family: string, style: string) => Promise.all([`latin-${style}`, `latin-ext-${style}`].map(s => readFont(`${family}/files/${family}-${s}`)));

it('draws breaks, when asked to, exactly as before', async () => {
  const faces: Faces = { sans: await face('barlow-condensed', '500-normal'), bold: await face('barlow-condensed', '700-normal'), slant: await face('libre-caslon-text', '400-italic') };
  const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
  const coast = buildCoast(sample);
  const lift = (title: string) => coast.lifts.find(l => l.title === title)!;
  const [end, away] = [new Date(2026, 11, 24, 23).getTime(), new Date(2025, 10, 20, 12).getTime()];
  const long = lifters.sixMonthBreak();
  const base = { coast, workouts: sample, units: 'kg', theme: 'day', showBreaks: true } as const;
  const pictures: Record<string, PosterOptions> = {
    lift: { ...base, lift: lift('Lat Pulldown (Cable)'), t: end },
    'lift in a break': { ...base, lift: lift('Lat Pulldown (Cable)'), t: away, theme: 'night' },
    session: { ...base, lift: lift('Triceps Rope Pushdown'), moment: { workoutId: 'sample-0591', set: { kg: 40, reps: 20 } }, t: end },
    'all lifts': { ...base, t: end },
    'all lifts in a break': { ...base, t: away },
    'another history': { ...base, coast: buildCoast(long), workouts: long, t: Math.max(...long.map(w => Date.parse(w.start))), units: 'lb' },
  };
  const found = Object.fromEntries(Object.entries(pictures).flatMap(([name, options]) => (['story', 'square', 'print'] as PosterKind[]).map(kind =>
    [`${name}, ${kind}`, createHash('sha256').update(composePoster(faces, kind, options, 'chart.example')).update(describePoster(kind, options)).digest('hex')])));
  if (process.env.WRITE_REFERENCE) writeFileSync(FILE, `${JSON.stringify(found, null, 2)}\n`);
  expect(found).toEqual(JSON.parse(readFileSync(FILE, 'utf8')));
}, 60_000);
