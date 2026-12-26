// The parts both charts share: colours, frame, key, tide rose and tide record.
import type { SummaryOptions } from '../app/words';
import { BRAND } from '../brand';
import { breaks, tideLine } from '../insights';
import type { Lift, Units, Workout } from '../types';
import { mix, stairs, type Box, type Sheet, type Step } from './draw';
import { DAY, dateText, dayOf } from './facts';

export type Kind = 'story' | 'square' | 'print';
export type Theme = 'day' | 'night';

export interface Palette {
  paper: string; land: string; shore: string; muted: string; water: string; deep: string;
  ink: string; soft: string; shoreInk: string; waterInk: string; coast: string; pale: string; accent: string;
}
export const PALETTES: Record<Theme, Palette> = {
  day: {
    paper: '#FBF4E1', land: '#F0D285', shore: '#A3BE8C', muted: '#D9C489', water: '#8CC4DC', deep: '#D9EEF3',
    ink: '#14222D', soft: '#54492A', shoreInk: '#263D21', waterInk: '#0B3A52', coast: '#1F6484', pale: '#FFFBF0', accent: '#A80F62',
  },
  night: {
    paper: '#0D1418', land: '#2B2717', shore: '#3D5A3F', muted: '#4B4431', water: '#2C7391', deep: '#0F3245',
    ink: '#EFE3C2', soft: '#C2B58F', shoreInk: '#DCE8CF', waterInk: '#CDEBF5', coast: '#7FC4DD', pale: '#0D1418', accent: '#FF86BE',
  },
};

export interface Request { kind: Kind; t: number; units: Units; theme: Theme; caption?: string; address: string; summary?: SummaryOptions; showBreaks?: boolean }
/** What a design needs to know about its sheet. `u` scales line weights and small type. */
export interface Spec { w: number; h: number; u: number; size: string; edge: number; foot: number; band: number; bar: number }
export const SPECS: Record<Kind, Spec> = {
  story: { w: 1080, h: 1920, u: 1, size: 'width="1080" height="1920"', edge: 30, foot: 64, band: 40, bar: 12 },
  square: { w: 1080, h: 1080, u: 0.9, size: 'width="1080" height="1080"', edge: 24, foot: 48, band: 34, bar: 10 },
  // A3 in tenths of a millimetre.
  print: { w: 2970, h: 4200, u: 2, size: 'width="297mm" height="420mm"', edge: 110, foot: 190, band: 78, bar: 24 },
};

/** Paper, outer neatline and the imprint in the margin. Returns the space inside the neatline. */
export function frame(sheet: Sheet, spec: Spec, colours: Palette, address: string): Box {
  const { u, edge, foot } = spec;
  sheet.rect({ x: 0, y: 0, w: spec.w, h: spec.h }, { fill: colours.paper });
  const box = { x: edge, y: edge, w: spec.w - edge * 2, h: spec.h - edge - foot };
  sheet.rect(box, { fill: 'none', stroke: colours.ink, 'stroke-width': 3.2 * u });
  const y = box.y + box.h + (foot + 13 * u) / 2;
  sheet.text(BRAND.fullName, box.x, y, { face: 'slant', size: 21 * u, fill: colours.ink });
  if (address) sheet.text(address, box.x + box.w, y, { size: 22 * u, fill: colours.ink, anchor: 'end', track: 0.5 * u });
  return box;
}

/** The shades of the water, from the shoreline out to open water. */
const RINGS = 5;
const shades = ({ water, deep }: Palette) => Array.from({ length: RINGS + 1 }, (_, i) => mix(water, deep, i / RINGS));

/** `shades` divides the swatch into steps, left to right. `sign` draws a line or a ring in the colour instead of an area. */
export interface KeyEntry { fill: string; text: string; sample?: string; shades?: string[]; sign?: 'line' | 'dashes' | 'ring' }
/** The blue swatch, in every shade the chart uses. When the chart itself holds no water, blue is only in the record at the foot. */
export const waterKey = (colours: Palette, onChart: string | false, hasRecord: boolean): KeyEntry[] =>
  onChart ? [{ fill: colours.deep, shades: shades(colours), text: onChart }] : hasRecord ? [{ fill: colours.water, text: 'Lately, in the strip below' }] : [];

/** Whether the record ever shows land above the tide. It holds every moment either of them changed. */
export const recordHasLand = (lifts: Lift[], from: number, to: number) => tideLine(lifts, from, to, 2).some(p => p.covered < p.reached);

/** Rows of swatches, left to right. Returns the baseline of the last row. */
export function key(sheet: Sheet, colours: Palette, entries: KeyEntry[], box: { x: number; y: number; w: number }, size: number): number {
  let { x, y } = box;
  for (const { fill, text, sample, shades: steps, sign } of entries) {
    const swatch = sample ? Math.max(size * 0.6, sheet.measure(sample, { face: 'bold', size })) : sign === 'ring' ? size : size * 1.35;
    const width = swatch + size * 0.4 + sheet.measure(text, { size });
    if (x > box.x && x + width > box.x + box.w) { x = box.x; y += size * 1.5; }
    if (sample) sheet.text(sample, x + swatch / 2, y, { face: 'bold', size, fill, anchor: 'middle' });
    else if (sign === 'ring') sheet.circle(x + swatch / 2, y - size * 0.34, size * 0.44, { fill: 'none', stroke: fill, 'stroke-width': size * 0.13 });
    else if (sign) {
      sheet.lines([[x, y - size * 0.34, x + swatch, y - size * 0.34]], { stroke: fill, 'stroke-width': size * (sign === 'line' ? 0.24 : 0.09), 'stroke-dasharray': sign === 'dashes' ? `${sheet.n(size * 0.36)} ${sheet.n(size * 0.135)}` : undefined });
    } else {
      const box = { x, y: y - size * 0.72, w: swatch, h: size * 0.76 };
      steps?.forEach((shade, i) => sheet.rect({ ...box, x: x + swatch * i / steps.length, w: swatch * (steps.length - i) / steps.length }, { fill: shade }));
      sheet.rect(box, { fill: steps ? 'none' : fill, stroke: colours.ink, 'stroke-width': size * 0.05 });
    }
    sheet.text(text, x + swatch + size * 0.4, y, { size, fill: colours.ink });
    x += width + size * 1.1;
  }
  return y;
}

/** The current tide, with an engraver's rings that follow the shore and thin out towards deep water. */
export function water(sheet: Sheet, colours: Palette, steps: Step[], base: number, up: -1 | 1, radius: number, ring: number, outline: number) {
  if (!steps.some(s => s.h > 0)) return;
  const open = stairs(sheet, steps, base, up, radius, false);
  const shape = stairs(sheet, steps, base, up, radius, true);
  const tones = shades(colours);
  sheet.path(shape, { fill: colours.deep });
  sheet.clip(shape, () => {
    for (let i = RINGS; i >= 1; i--) {
      sheet.path(open, { fill: 'none', stroke: tones[i - 1]!, 'stroke-width': i * ring * 2, 'stroke-linejoin': 'round' });
    }
  });
  sheet.path(open, { fill: 'none', stroke: colours.coast, 'stroke-width': outline, 'stroke-linejoin': 'round' });
}

const MAX_RINGS = 6;
const ROSE_LEADING = 1.25;
const yearOf = (day: number) => new Date(day * DAY).getUTCFullYear();
/** The oldest year with its own ring. */
function firstRing(trained: Set<number>, t: number): number {
  const now = new Date(t).getFullYear();
  return Math.max([...trained].reduce((year, day) => Math.min(year, yearOf(day)), now), now - MAX_RINGS + 1);
}

/** A calendar with one tick says nothing, so the rose starts with the second training day. */
export const hasRose = (trained: Set<number>) => trained.size > 1;

/** How to read the rose, written under it. */
export function roseNotes(trained: Set<number>, newGround: Set<number>, t: number): { text: string; accent?: boolean }[] {
  const year = new Date(t).getFullYear();
  const date = dateText(t);
  return [
    { text: 'One tick, one training day' },
    ...(newGround.size ? [{ text: 'In colour: new ground', accent: true }] : []),
    { text: firstRing(trained, t) < year ? `Outer ring: ${year}. Pointer: ${date.slice(0, -5)}` : `Pointer: ${date}` },
  ];
}
/** Where the rose and its notes end. */
export const roseEnd = (at: { y: number; r: number }, note: number, lines: number) => at.y + at.r * 1.03 + note * (1.5 + (lines - 1) * ROSE_LEADING);

/**
 * A compass rose that is really a calendar: one turn is a year, January at the top, one ring for each year,
 * one tick for each training day. Accent ticks are days of new ground. The pointer is the date of the chart.
 */
export function rose(sheet: Sheet, colours: Palette, at: { x: number; y: number; r: number }, trained: Set<number>, newGround: Set<number>, t: number, note: number) {
  const { x, y, r } = at;
  const now = new Date(t).getFullYear();
  const first = firstRing(trained, t);
  const rings = now - first + 1;
  const [inner, outer] = [r * 0.4, r * 0.86];
  const width = Math.min((outer - inner) / rings, r * 0.2);
  const start = outer - width * rings;
  const angleOf = (day: number) => (day - Date.UTC(yearOf(day), 0, 1) / DAY) / 366 * Math.PI * 2 - Math.PI / 2;
  const ray = (angle: number, from: number, to: number): [number, number, number, number] =>
    [x + Math.cos(angle) * from, y + Math.sin(angle) * from, x + Math.cos(angle) * to, y + Math.sin(angle) * to];
  const corners = (points: [number, number, number, number][]) => points.map(p => `${sheet.n(p[2])} ${sheet.n(p[3])}`).join('L');

  sheet.circle(x, y, r * 1.02, { fill: colours.land });
  for (let i = 0; i <= rings; i++) sheet.circle(x, y, start + width * i, { fill: 'none', stroke: colours.ink, 'stroke-width': r * (i === rings ? 0.014 : 0.005) });
  const ticks = (days: Iterable<number>) => [...days].filter(day => yearOf(day) >= first).map(day => {
    const base = start + (yearOf(day) - first) * width;
    return ray(angleOf(day), base + width * 0.14, base + width * 0.86);
  });
  sheet.lines(ticks([...trained].filter(day => !newGround.has(day))), { stroke: colours.ink, 'stroke-width': r * 0.0085, opacity: 0.8 });
  sheet.lines(ticks(newGround), { stroke: colours.accent, 'stroke-width': r * (newGround.size > 150 ? 0.0095 : 0.016) });

  [...'JFMAMJJASOND'].forEach((letter, i) => {
    const [, , lx, ly] = ray((i + 0.5) / 12 * Math.PI * 2 - Math.PI / 2, 0, r * 0.945);
    sheet.text(letter, lx, ly + r * 0.034, { size: r * 0.1, fill: colours.ink, anchor: 'middle' });
  });
  sheet.lines(Array.from({ length: 12 }, (_, i) => ray(i / 12 * Math.PI * 2 - Math.PI / 2, outer, outer + r * 0.05)), { stroke: colours.ink, 'stroke-width': r * 0.01 });

  const star = start * 0.9;
  const point = (angle: number, length: number, waist: number) => {
    for (const side of [-1, 1]) {
      sheet.path(`M${sheet.n(x)} ${sheet.n(y)}L${corners([ray(angle + side * Math.PI / 4, 0, waist), ray(angle, 0, length)])}Z`,
        { fill: side < 0 ? colours.ink : colours.pale, stroke: colours.ink, 'stroke-width': r * 0.006, 'stroke-linejoin': 'round' });
    }
  };
  for (let i = 0; i < 4; i++) point(i * Math.PI / 2 + Math.PI / 4, star * 0.62, star * 0.17);
  for (let i = 0; i < 4; i++) point(i * Math.PI / 2 - Math.PI / 2, star, star * 0.2);

  const today = new Date(t);
  const angle = angleOf(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / DAY);
  sheet.path(`M${corners([ray(angle, 0, r), ray(angle - 0.05, 0, r * 1.12), ray(angle + 0.05, 0, r * 1.12)])}Z`,
    { fill: colours.ink, stroke: colours.land, 'stroke-width': r * 0.012 });
  roseNotes(trained, newGround, t).forEach(({ text, accent }, i) =>
    sheet.text(text, x, y + r * 1.03 + note * (1.1 + i * ROSE_LEADING), { size: note, fill: accent ? colours.accent : colours.ink, anchor: 'middle' }));
}

/** Faint bearings from the rose across the land, as on old sea charts. */
export function rhumbs(sheet: Sheet, colours: Palette, at: { x: number; y: number }, box: Box, width: number) {
  const reach = box.w + box.h;
  sheet.clip(sheet.boxPath(box), () => sheet.lines(Array.from({ length: 32 }, (_, i) => {
    const angle = i / 16 * Math.PI;
    return [at.x, at.y, at.x + Math.cos(angle) * reach, at.y + Math.sin(angle) * reach] as [number, number, number, number];
  }), { stroke: colours.ink, 'stroke-width': width, opacity: 0.14 }));
}

/** The whole history in one strip: ground reached, the tide over it, and, when asked for, the longest finished breaks. Nothing for a single day. */
export function tideRecord(sheet: Sheet, colours: Palette, lifts: Lift[], workouts: Workout[], span: { from: number; to: number }, box: Box, u: number, points: number, showBreaks = false, land = colours.shore) {
  const { from, to } = span;
  const label = 19 * u;
  if (dayOf(from) === dayOf(to)) return;
  const chart = { x: box.x, y: box.y + label * 1.5, w: box.w, h: box.h - label * 3.2 };
  const base = chart.y + chart.h;
  const x = (at: number) => chart.x + (at - from) / Math.max(1, to - from) * chart.w;
  const line = tideLine(lifts, from, to, points);
  const top = Math.max(1, line.at(-1)?.reached ?? 1);
  const n = (v: number) => sheet.n(v);
  const along = (pick: 'covered' | 'reached') => line.map((p, i) => `${i ? 'L' : 'M'}${n(x(p.t))} ${n(base - p[pick] / top * chart.h)}`).join('');
  if (line.length > 1) {
    const close = `L${n(x(line.at(-1)!.t))} ${n(base)}L${n(x(line[0]!.t))} ${n(base)}Z`;
    sheet.path(along('reached') + close, { fill: land });
    sheet.path(along('covered') + close, { fill: colours.water });
    sheet.path(along('covered'), { fill: 'none', stroke: colours.coast, 'stroke-width': 1.3 * u, 'stroke-linejoin': 'round' });
    sheet.path(along('reached'), { fill: 'none', stroke: colours.ink, 'stroke-width': 2.6 * u, 'stroke-linejoin': 'round' });
  }

  // One bar per quarter, or per month in a short history.
  const months = (to - from) / DAY < 500 ? 1 : 3;
  const start = new Date(from);
  const cursor = new Date(start.getFullYear(), Math.floor(start.getMonth() / months) * months, 1);
  const bar = 7 * u;
  sheet.rect({ x: chart.x, y: base, w: chart.w, h: bar }, { fill: colours.pale });
  let labelled = -Infinity;
  while (cursor.getTime() < to) {
    const a = Math.max(from, cursor.getTime());
    const [year, slot] = [cursor.getFullYear(), cursor.getMonth() / months];
    cursor.setMonth(cursor.getMonth() + months);
    if (slot % 2 === 0) sheet.rect({ x: x(a), y: base, w: x(Math.min(to, cursor.getTime())) - x(a), h: bar }, { fill: colours.ink });
    if (slot !== 0 && a !== from) continue;
    const end = x(a) + sheet.measure(String(year), { size: label });
    const next = a === from && slot !== 0 ? x(new Date(year + 1, 0, 1).getTime()) : Infinity;
    if (x(a) > labelled + label * 0.4 && end <= chart.x + chart.w && end + label * 0.4 < next) {
      sheet.text(String(year), x(a), base + bar + label * 1.05, { size: label, fill: colours.ink });
      labelled = end;
    }
  }
  sheet.rect({ x: chart.x, y: base, w: chart.w, h: bar }, { fill: 'none', stroke: colours.ink, 'stroke-width': u });

  if (!showBreaks) return;
  const placed: [number, number][] = [];
  for (const pause of breaks(workouts, to).filter(b => !b.ongoing && b.to > from && b.days >= 21).sort((a, b) => b.days - a.days)) {
    const [a, b] = [x(Math.max(from, pause.from)), x(pause.to)];
    const text = `${pause.days}-day break`;
    const half = sheet.measure(text, { size: label }) / 2;
    const middle = Math.min(chart.x + chart.w - half, Math.max(chart.x + half, (a + b) / 2));
    if (placed.length >= 6 || placed.some(([l, r]) => middle - half < r + label * 0.5 && middle + half > l - label * 0.5)) continue;
    placed.push([middle - half, middle + half]);
    sheet.text(text, middle, box.y + label * 0.72, { size: label, fill: colours.ink, anchor: 'middle' });
    sheet.lines([[a, box.y + label * 1.12, b, box.y + label * 1.12]], { stroke: colours.ink, 'stroke-width': 1.8 * u });
  }
}
