// One lift as a sheet chart: weight along the foot, reps up the side, the title on ground never reached.
// With a moment, the same chart is led by one set of one session.
import type { Coast, Corner, Lift, Units, Workout } from '../types';
import { Sheet, stairs, type Box, type Step } from './draw';
import { dateText, dayOf, liftFacts, momentFacts, plural, tidelines, weightText, windowText, type LiftFacts, type Moment, type MomentFacts } from './facts';
import type { Faces } from './fonts';
import { PALETTES, SPECS, frame, hasRose, key, rhumbs, rose, recordHasLand, roseEnd, roseNotes, tideRecord, water, waterKey, type Kind, type Palette, type Request } from './furniture';

interface Design {
  /** Room under the weight scale for the key and the tide record. */
  foot: number; strip: number; pad: number; top: number;
  titleSizes: number[]; titleLines: number; note: number; rose: number;
  scale: number; maxRow: number; maxSounding: number; minSounding: number; date: number; key: number; tidelines: number; points: number;
  moment: { top: number; name: number[]; hero: number[]; note: number };
}
const DESIGNS: Record<Kind, Design> = {
  story: { foot: 296, strip: 178, pad: 36, top: 96, titleSizes: [104, 92, 80, 68, 56], titleLines: 3, note: 27, rose: 158, scale: 22, maxRow: 64, maxSounding: 27, minSounding: 10, date: 20, key: 20, tidelines: 3, points: 260,
    moment: { top: 92, name: [84, 74, 64, 54, 46], hero: [236, 212, 188, 164, 140, 112, 86], note: 34 } },
  square: { foot: 158, strip: 100, pad: 28, top: 46, titleSizes: [74, 66, 58, 50, 42], titleLines: 2, note: 23, rose: 98, scale: 19, maxRow: 48, maxSounding: 22, minSounding: 9, date: 17, key: 17.5, tidelines: 2, points: 260,
    moment: { top: 46, name: [58, 52, 46, 40, 34], hero: [150, 134, 118, 102, 84], note: 25 } },
  print: { foot: 830, strip: 300, pad: 90, top: 110, titleSizes: [270, 240, 210, 180, 150], titleLines: 3, note: 62, rose: 390, scale: 46, maxRow: 150, maxSounding: 58, minSounding: 18, date: 40, key: 38, tidelines: 4, points: 700,
    moment: { top: 160, name: [220, 195, 170, 145, 120], hero: [640, 570, 500, 430, 360, 290], note: 84 } },
};
const MAX_REPS = 60;

/** Everything above the chart. The chart takes what is left below `end`. */
interface Header { end: number; draw: () => void }

export function liftPoster(faces: Faces, lift: Lift, coast: Coast, workouts: Workout[], asked: Request, wanted?: Moment): string {
  const { request, facts, moment } = resolve(lift, coast, asked, wanted);
  const { kind, t, units, theme, address } = request;
  const [spec, full, colours] = [SPECS[kind], DESIGNS[kind], PALETTES[theme]];
  // A single day has no record to draw, so its room goes to the chart.
  const recorded = !!facts && dayOf(facts.firstT) < dayOf(t);
  const design = recorded ? full : { ...full, foot: full.foot - full.strip, strip: 0 };
  const { u, band, bar } = spec;
  const sheet = new Sheet(spec.w, spec.h, faces, 1);
  const box = frame(sheet, spec, colours, address);
  const map: Box = { x: box.x + band + bar, y: box.y + band + bar, w: box.w - (band + bar) * 2, h: box.h - (band + bar) * 2 - design.foot };
  const base = map.y + map.h;
  const roseAt = { x: map.x + map.w - design.pad - design.rose, y: map.y + design.top + design.rose * 1.12 - design.note, r: design.rose };
  const header = moment ? momentHeader(sheet, colours, lift, moment, design, map, request) : chartHeader(sheet, colours, lift, facts, design, map, roseAt, request);

  const best = Math.min(MAX_REPS, facts?.mark[0] ?? 10);
  const row = Math.min(design.maxRow, (base - header.end) / (best + 0.5));
  const column = map.w / lift.weights.length;
  const grid: Grid = { map, base, row, column };
  const yOf = (reps: number) => base - reps * row;
  const steps = (heights: number[]): Step[] => heights.map((h, i) => ({ x0: map.x + i * column, x1: map.x + (i + 1) * column, h: Math.min(h, MAX_REPS + 1) * row }));
  const radius = Math.min(column, row * 2) * 0.42;
  const land = facts?.state === 'retired' ? colours.muted : colours.shore;

  sheet.rect(map, { fill: colours.land });
  // The bearings meet in the rose, or in the set the poster is about. With neither, in the corner.
  const centre = moment ? { x: map.x + (moment.column + 0.5) * column, y: yOf(Math.min(moment.corner.reps, MAX_REPS) - 0.5) } : hasRose(facts?.trained ?? new Set()) ? roseAt : { x: map.x + map.w, y: map.y };
  rhumbs(sheet, colours, centre, map, 0.9 * u);
  const fives: number[] = [];
  for (let reps = 5; yOf(reps) > map.y; reps += 5) fives.push(reps);
  sheet.lines(fives.map(r => [map.x, yOf(r), map.x + map.w, yOf(r)]), { stroke: colours.ink, 'stroke-width': 0.8 * u, opacity: 0.16 });

  let sounded: 'numbers' | 'dots' = 'numbers';
  if (facts) {
    const mark = steps(facts.mark);
    sheet.clip(sheet.boxPath({ ...map, y: yOf(MAX_REPS), h: base - yOf(MAX_REPS) }), () => {
      const shape = stairs(sheet, mark, base, -1, radius, true);
      sheet.path(shape, { fill: land });
      water(sheet, colours, steps(facts.tide), base, -1, radius, 9 * u, 1.5 * u);
      if (moment?.kind === 'new') sheet.clip(shape, () => sheet.path(taken(sheet, mark, steps(moment.before), base), { fill: colours.accent }));
      const dashes = [[2, 4], [8, 4], [14, 4], [14, 4, 2, 4]].slice(-design.tidelines);
      if (!moment) tidelines(lift, t, design.tidelines).forEach((line, i) => {
        sheet.path(stairs(sheet, steps(line.heights), base, -1, radius, false),
          { fill: 'none', stroke: colours.ink, 'stroke-width': 1.4 * u, 'stroke-dasharray': dashes[i]!.map(d => d * u).join(' '), opacity: 0.8 });
      });
      sheet.path(stairs(sheet, mark, base, -1, radius, false), { fill: 'none', stroke: colours.ink, 'stroke-width': 4.4 * u, 'stroke-linejoin': 'round' });
    });
    sounded = soundings(sheet, colours, facts, moment, design, grid);
    if (!moment) tidelineLabels(sheet, colours, facts, t, design, grid, land);
    cornerDates(sheet, colours, facts, moment, design, grid);
  }

  header.draw();
  borderScale(sheet, colours, lift, design, request, { ...grid, band, bar }, u);
  foot(sheet, colours, lift, facts, moment, workouts, request, design, sounded, { x: map.x, y: base + bar + band, w: map.w, h: design.foot }, u);

  const words = describe(lift, facts, moment, t, units);
  return sheet.finish(spec.size, words.title, words.text);
}

/** A moment is charted as of its own session. Without a mapped set in that session the sheet is the lift's chart. */
function resolve(lift: Lift, coast: Coast, asked: Request, wanted?: Moment): { request: Request; facts: LiftFacts | null; moment: MomentFacts | null } {
  const moment = wanted ? momentFacts(lift, wanted) : null;
  const request = moment ? { ...asked, t: moment.t } : asked;
  return { request, facts: liftFacts(lift, coast, request.t), moment };
}

/** What the sheet shows, in words. */
export function liftWords(lift: Lift, coast: Coast, asked: Request, wanted?: Moment): { title: string; text: string } {
  const { request, facts, moment } = resolve(lift, coast, asked, wanted);
  return describe(lift, facts, moment, request.t, request.units);
}

function chartHeader(sheet: Sheet, colours: Palette, lift: Lift, facts: LiftFacts | null, design: Design, map: Box, roseAt: { x: number; y: number; r: number }, { t, units, caption }: Request): Header {
  const { note, top } = design;
  const left = map.x + design.pad;
  const [trained, newGround] = [facts?.trained ?? new Set<number>(), facts?.newGround ?? new Set<number>()];
  const dated = hasRose(trained);
  const textWidth = (dated ? roseAt.x - design.rose : map.x + map.w) - design.pad - left;
  const title = sheet.fit(lift.title, textWidth, design.titleLines, design.titleSizes, 'bold');
  const notes = headerNotes(facts, t, units).flatMap(n => sheet.wrap(n.text, textWidth, 2, { face: n.face, size: note }).map(text => ({ ...n, text })));
  const captionLines = caption ? sheet.wrap(caption, textWidth, 2, { face: 'slant', size: note }) : [];
  const titleTop = map.y + top + note * 0.55;
  const notesTop = titleTop + title.size * 0.92 * title.lines.length + note * 0.75;
  const roseNote = design.key * 0.95;
  return {
    end: Math.max(notesTop + (notes.length + captionLines.length * 1.1) * note * 1.32 + note * 0.6, dated ? roseEnd(roseAt, roseNote, roseNotes(trained, newGround, t).length) + note * 0.5 : 0),
    draw() {
      sheet.text('A chart of', left, map.y + top - note * 0.2, { face: 'slant', size: note * 1.15, fill: colours.ink });
      title.lines.forEach((line, i) => sheet.text(line, left - title.size * 0.03, titleTop + title.size * (0.72 + i * 0.92), { face: 'bold', size: title.size, fill: colours.ink }));
      notes.forEach((n, i) => sheet.text(n.text, left, notesTop + note * (0.8 + i * 1.32), { face: n.face, size: note, fill: n.accent ? colours.accent : colours.ink }));
      captionLines.forEach((line, i) => sheet.text(line, left, notesTop + note * (1.1 + (notes.length + i) * 1.32), { face: 'slant', size: note, fill: colours.soft }));
      if (dated) rose(sheet, colours, roseAt, trained, newGround, t, roseNote);
    },
  };
}

/** The set as large as the sheet allows, with its lift above and what stood before it below. */
function momentHeader(sheet: Sheet, colours: Palette, lift: Lift, moment: MomentFacts, design: Design, map: Box, { units, caption }: Request): Header {
  const { top, note } = design.moment;
  const left = map.x + design.pad;
  const width = map.w - design.pad * 2;
  const isNew = moment.kind === 'new';
  const name = sheet.fit(lift.title, width, 1, design.moment.name, 'bold');
  const hero = sheet.fit(setText(moment.corner, units), width, 1, design.moment.hero, 'bold');
  const notes = momentNotes(moment, units).flatMap(text => sheet.wrap(text, width, 2, { face: 'slant', size: note }));
  const captionLines = caption ? sheet.wrap(caption, width, 1, { face: 'slant', size: note }) : [];
  const nameTop = map.y + top + note * 0.4;
  const heroTop = nameTop + name.size * name.lines.length + note * 0.35;
  const notesTop = heroTop + hero.size * (0.86 * hero.lines.length + 0.1) + note * 0.2;
  const lineAt = (i: number) => notesTop + note * (0.8 + i * 1.32);
  return {
    // Room for the date over the highest corner, too.
    end: lineAt(notes.length + captionLines.length - 1) + note * 0.5 + design.date * 1.7,
    draw() {
      sheet.text(isNew ? 'New ground on' : dateText(moment.t), left, map.y + top - note * 0.1, { face: 'slant', size: note * 1.1, fill: colours.ink });
      name.lines.forEach((line, i) => sheet.text(line, left - name.size * 0.03, nameTop + name.size * (0.76 + i), { face: 'bold', size: name.size, fill: colours.ink }));
      hero.lines.forEach((line, i) => sheet.text(line, left - hero.size * 0.03, heroTop + hero.size * (0.74 + i * 0.86), { face: 'bold', size: hero.size, fill: isNew ? colours.accent : colours.ink }));
      [...notes, ...captionLines].forEach((line, i) => sheet.text(line, left, lineAt(i), { face: 'slant', size: note, fill: i < notes.length ? colours.ink : colours.soft }));
    },
  };
}

const setText = ({ kg, reps }: Corner, units: Units) => `${weightText(kg, units)}\u00a0${units}\u00a0\u00d7\u00a0${reps}`;

/** One fact about the set, and one about what stood before it. */
export function momentNotes({ kind, corner, column, before, previous, first, t, day }: MomentFacts, units: Units): string[] {
  const weight = `${weightText(corner.kg, units)}\u00a0${units}`;
  const since = `${first.exact ? 'First done on' : 'First matched or beaten on'} ${dateText(first.t)}.`;
  const until = previous ? [previous.sameWeight
    ? `Until then the most at ${weight} or heavier was ${plural(previous.corner.reps, 'rep')}, set on ${dateText(previous.t)}.`
    : `Until then the heaviest set was ${setText(previous.corner, units)}, first done on ${dateText(previous.t)}.`] : [];
  switch (kind) {
    case 'new': return [`Never done before ${dateText(t)}.`, ...until];
    case 'level': return [`As many reps as had ever been done at ${weight} or heavier.`, since];
    case 'inside': return [since, `The most at ${weight} or heavier was ${plural(previous!.corner.reps, 'rep')}, set on ${dateText(previous!.t)}.`];
    // Too early to call new ground. The rule is the app's business, so the poster only says what happened.
    case 'charting': return [`The ${['first', 'second', 'third'][day - 1]} day of this lift on the map.`, ...(corner.reps > before[column]! ? until : [])];
  }
}

/** The ground between two edges, as one shape for each run of columns where the edge moved. */
function taken(sheet: Sheet, now: Step[], before: Step[], base: number): string {
  const n = (v: number) => sheet.n(v);
  let d = '';
  for (let i = 0; i < now.length; i++) {
    if (now[i]!.h <= before[i]!.h) continue;
    const start = i;
    while (i + 1 < now.length && now[i + 1]!.h > before[i + 1]!.h) i++;
    const [over, under] = [now.slice(start, i + 1), before.slice(start, i + 1).reverse()];
    d += `M${over.map(s => `${n(s.x0)} ${n(base - s.h)}L${n(s.x1)} ${n(base - s.h)}`).join('L')}L${under.map(s => `${n(s.x1)} ${n(base - s.h)}L${n(s.x0)} ${n(base - s.h)}`).join('L')}Z`;
  }
  return d;
}

interface Note { text: string; face: 'sans' | 'slant'; accent?: boolean }
function headerNotes(facts: LiftFacts | null, t: number, units: Request['units']): Note[] {
  if (!facts) return [{ text: `Nothing logged by ${dateText(t)}.`, face: 'slant' }];
  const { days, firstT, lastT, latest } = facts;
  const span = dayOf(firstT) === dayOf(lastT) ? dateText(firstT) : `${dateText(firstT)} to ${dateText(lastT)}`;
  const notes: Note[] = [{ text: `${plural(days, 'training day')}, ${span}`, face: 'slant' }];
  if (facts.state === 'retired') notes.push({ text: `Retired. Last done ${dateText(lastT)}`, face: 'sans' });
  const over = facts.soundings.reduce((n, s) => n + (s.reps > MAX_REPS ? s.sets : 0), 0);
  if (over) notes.push({ text: `${plural(over, 'set')} of more than ${MAX_REPS} reps not drawn`, face: 'sans' });
  if (latest) notes.push({ text: `Latest new ground: ${weightText(latest.corner.kg, units)} ${units} \u00d7 ${latest.corner.reps}, ${dateText(latest.t)}`, face: 'sans', accent: true });
  return notes;
}

interface Grid { map: Box; base: number; row: number; column: number }

/** How many sets were logged at each weight and rep count. Dots stand in when the cells are too small to read. */
function soundings(sheet: Sheet, colours: Palette, facts: LiftFacts, moment: MomentFacts | null, design: Design, { map, base, row, column }: Grid): 'numbers' | 'dots' {
  const size = Math.min(design.maxSounding, row * 0.78, column * 0.5);
  // A moment is about one set, so the rest may be dots sooner than on the lift's own chart.
  const numbers = size >= design.minSounding * (moment ? 1.3 : 1);
  for (const { column: c, reps, sets, wet } of facts.soundings) {
    if (reps > MAX_REPS) continue;
    const [x, y] = [map.x + (c + 0.5) * column, base - (reps - 0.5) * row];
    const onNew = moment?.kind === 'new' && reps > moment.before[c]!;
    const fill = onNew ? colours.pale : wet ? colours.waterInk : colours.shoreInk;
    const ringed = moment ?? facts.latest;
    if (ringed?.column === c && ringed.corner.reps === reps) {
      sheet.circle(x, y, Math.max(size * 0.78, design.minSounding * 0.8), { fill: 'none', stroke: onNew ? colours.pale : moment ? colours.ink : colours.accent, 'stroke-width': size * 0.13 });
    }
    if (numbers) sheet.text(String(sets), x, y + size * 0.35, { face: 'bold', size, fill, anchor: 'middle' });
    else sheet.circle(x, y, Math.min(row, column) * Math.min(0.46, 0.16 + 0.05 * Math.sqrt(sets)), { fill });
  }
  return numbers ? 'numbers' : 'dots';
}

/** Names of the older lines, written up the last fall of each, or along the first level stretch when the fall is short. */
function tidelineLabels(sheet: Sheet, colours: Palette, facts: LiftFacts, t: number, design: Design, { map, base, row, column }: Grid, land: string) {
  const used: number[] = [];
  for (const { label, heights } of tidelines(facts.lift, t, design.tidelines).reverse()) {
    const last = heights.findLastIndex(h => h > 0);
    const x = map.x + (last + 1) * column;
    const size = design.date;
    const width = sheet.measure(label, { size });
    if (heights[last]! * row < width + size || used.some(other => Math.abs(other - x) < size * 1.4)) {
      const [level, across] = [heights[0]!, Math.ceil((width + size) / column)];
      const free = (level + 1) * row < map.h && heights.slice(0, across).every(h => h === level) && across <= heights.length
        && !facts.soundings.some(s => s.column < across && s.reps > level && (s.reps - 1 - level) * row < size * 1.3);
      if (free) sheet.text(label, map.x + size * 0.5, base - level * row - size * 0.35, { size, fill: colours.ink, halo: facts.tide[0]! > level ? colours.deep : facts.mark[0]! > level ? land : colours.land });
      continue;
    }
    used.push(x);
    const at = Math.min(x, map.x + map.w - size);
    sheet.text(label, at + size * 0.35, base - size * 0.6, { size, fill: colours.ink, rotate: -90, halo: facts.tide[last]! > 0 ? colours.deep : land });
  }
}

/** The day each corner of the high-water mark was set, written on the dry side where there is room. */
function cornerDates(sheet: Sheet, colours: Palette, facts: LiftFacts, moment: MomentFacts | null, design: Design, { map, base, row, column }: Grid) {
  const size = design.date;
  const taken: Box[] = [];
  const clear = (b: Box) => b.x >= map.x && b.x + b.w <= map.x + map.w - size * 0.3
    && !taken.some(o => b.x < o.x + o.w + size * 0.4 && o.x < b.x + b.w + size * 0.4 && b.y < o.y + o.h && o.y < b.y + b.h)
    && facts.mark.every((h, i) => {
      const x = map.x + i * column;
      return x + column < b.x - size * 0.3 || x > b.x + b.w || base - Math.min(h, MAX_REPS) * row > b.y + b.h;
    });
  for (const corner of [...facts.corners].sort((a, b) => b.t - a.t)) {
    const text = dateText(corner.t);
    const cut = text.lastIndexOf('\u00a0');
    const x = map.x + (corner.column + 1) * column;
    const y = base - Math.min(corner.corner.reps, MAX_REPS) * row - size * 0.35;
    // On one line, or with the year underneath where the step is narrow.
    for (const lines of [[text], [text.slice(0, cut), text.slice(cut + 1)]]) {
      const [w, h] = [Math.max(...lines.map(l => sheet.measure(l, { size }))), lines.length * size];
      const spot = [x + size * 0.5, x - w - size * 0.5, x - w / 2].map(at => ({ x: at, y: y - h, w, h })).find(clear);
      if (!spot) continue;
      taken.push(spot);
      lines.forEach((l, i) => sheet.text(l, spot.x, spot.y + size * (0.82 + i), { size, fill: (moment ? moment.kind === 'new' && corner.t === moment.t : corner === facts.latest) ? colours.accent : colours.ink }));
      break;
    }
  }
}

/** Black and white bars on all four sides. They are the axes: one bar per weight, one per five reps. */
function borderScale(sheet: Sheet, colours: Palette, lift: Lift, design: Design, request: Request, g: Grid & { band: number; bar: number }, u: number) {
  const { map, base, row, column, band, bar } = g;
  const outer = { x: map.x - bar, y: map.y - bar, w: map.w + bar * 2, h: map.h + bar * 2 };
  const line = { fill: 'none', stroke: colours.ink, 'stroke-width': 1.4 * u };
  for (const y of [outer.y, base]) sheet.rect({ ...outer, y, h: bar }, { fill: colours.pale });
  for (const x of [outer.x, map.x + map.w]) sheet.rect({ ...outer, x, w: bar }, { fill: colours.pale });
  for (let i = 0; i < lift.weights.length; i += 2) {
    for (const y of [outer.y, base]) sheet.rect({ x: map.x + i * column, y, w: column, h: bar }, { fill: colours.ink });
  }
  for (let reps = 0; base - reps * row > map.y; reps += 10) {
    const top = Math.max(map.y, base - (reps + 5) * row);
    for (const x of [outer.x, map.x + map.w]) sheet.rect({ x, y: top, w: bar, h: base - reps * row - top }, { fill: colours.ink });
  }
  sheet.rect(outer, line);
  sheet.rect(map, line);

  const size = design.scale;
  const middle = size * 0.36;
  let edge = -Infinity;
  lift.weights.forEach((kg, i) => {
    const text = weightText(kg, request.units);
    const x = map.x + (i + 0.5) * column;
    const half = sheet.measure(text, { size }) / 2;
    if (x - half < edge + size * 0.35) return;
    edge = x + half;
    for (const y of [outer.y - band / 2, base + bar + band / 2]) sheet.text(text, x, y + middle, { size, fill: colours.ink, anchor: 'middle' });
  });
  const sides = [outer.x - band / 2, map.x + map.w + bar + band / 2];
  for (let reps = 5; base - (reps - 0.5) * row > map.y + size / 2; reps += 5) {
    for (const x of sides) sheet.text(String(reps), x, base - (reps - 0.5) * row + middle, { size, fill: colours.ink, anchor: 'middle' });
  }
  const word = { face: 'slant', size: size * 0.95, fill: colours.ink, anchor: 'middle' } as const;
  for (const x of sides) sheet.text(request.units, x, base + bar + band / 2 + middle, word);
  if (row * 4 > size * 2.4) sheet.text('reps', sides[0]! + middle, base - 7 * row, { ...word, rotate: -90 });
}

function foot(sheet: Sheet, colours: Palette, lift: Lift, facts: LiftFacts | null, moment: MomentFacts | null, workouts: Workout[], request: Request, design: Design, sounded: 'numbers' | 'dots', box: Box, u: number) {
  if (!facts) return;
  const { kind, t, units } = request;
  const { covered, reached } = facts.coverage;
  const retired = facts.state === 'retired';
  const record = design.strip > 0;
  const combinations = plural(reached, 'weight and rep combination');
  const tide = moment?.kind === 'new' ? `${plural(moment.gained, 'weight and rep combination')} reached for the first time in this session`
    : !record ? `${combinations} reached on the first day`
    : retired ? `${combinations} reached before it was retired`
    : covered ? `${combinations} reached, ${covered < reached ? `${covered.toLocaleString('en-US')} of them matched` : 'all matched'} in those ${facts.window} days`
    : `${combinations} reached. The high-water mark stays where it was`;
  const size = design.key;
  const accent = { fill: colours.accent, text: moment ? 'New this session' : 'New ground' };
  const end = key(sheet, colours, [
    ...(moment?.kind === 'new' ? [accent] : []),
    ...waterKey(colours, covered > 0 && `Matched ${windowText(facts.window, t)}`, record),
    ...(recordHasLand([lift], facts.firstT, t) ? [retired ? { fill: colours.muted, text: 'Reached before this lift was retired' } : { fill: colours.shore, text: 'Reached before, not lately' }] : []),
    { fill: colours.land, text: 'Never done' },
    sounded === 'numbers' ? { fill: colours.ink, sample: '12', text: 'Sets logged there' } : { fill: colours.ink, sample: '\u2022', text: 'Sets, larger for more' },
    ...(!moment && facts.newGround.size ? [accent] : []),
  ], { x: box.x, y: box.y + size * 1.3, w: box.w }, size);

  const strip = { x: box.x, y: box.y + box.h - design.strip - size * 0.4, w: box.w, h: design.strip };
  tideRecord(sheet, colours, [lift], workouts, { from: facts.firstT, to: t }, strip, kind === 'square' ? 0.85 : u, design.points, retired ? colours.muted : colours.shore);
  if (kind === 'square') return;
  sheet.text(tide, box.x, strip.y - size * 0.75, { face: 'slant', size: size * 1.08, fill: colours.ink });
  if (kind !== 'print') return;

  // The printed sheet has room for its own explanations and a list of dates.
  const top = end + size * 2.1;
  const small = 33;
  const heading = (text: string, x: number) => sheet.text(text, x, top, { face: 'bold', size: 36, fill: colours.ink, track: 1.5 });
  const half = box.w * 0.46;
  heading(units === 'kg' ? 'Soundings in sets, weights in kilograms' : 'Soundings in sets, weights in pounds', box.x);
  sheet.wrap(`The heavy line is the high-water mark: every weight and rep count matched or beaten so far. It never moves back. ${sounded === 'numbers' ? 'Numbers count the working sets logged at each spot.' : 'Dots are working sets, larger where there are more.'} Columns are the weights used, evenly spaced, whatever the step between them.${moment || !hasRose(facts.trained) ? '' : ' In the rose, one turn is a year, one ring is each year with the latest outside, and one tick is a training day.'}`, half, 7, { size: small })
    .forEach((line, i) => sheet.text(line, box.x, top + small * 1.5 + i * small * 1.32, { size: small, fill: colours.ink }));

  const recent = lift.events.filter(e => e.t <= t && facts.newGround.has(dayOf(e.t))).reverse().slice(0, 12);
  if (!recent.length) return;
  const x = box.x + box.w * 0.52;
  heading('Latest new ground', x);
  recent.forEach((event, i) => {
    const at = { x: x + Math.floor(i / 6) * box.w * 0.25, y: top + small * 1.5 + (i % 6) * small * 1.32 };
    sheet.text(dateText(event.t), at.x, at.y, { size: small, fill: colours.ink });
    sheet.text(`${weightText(event.corner.kg, units)} ${units} \u00d7 ${event.corner.reps}`, at.x + 215, at.y, { face: 'bold', size: small, fill: i ? colours.ink : colours.accent });
  });
}

function describe(lift: Lift, facts: LiftFacts | null, moment: MomentFacts | null, t: number, units: Units): { title: string; text: string } {
  const title = `${lift.title.trim()}${moment ? `, ${setText(moment.corner, units)}` : ''}, ${dateText(t)}`;
  if (!facts) return { title, text: `Nothing logged by ${dateText(t)}.` };
  const { covered, reached } = facts.coverage;
  const corners = facts.corners.map(c => `${weightText(c.corner.kg, units)} ${units} for ${c.corner.reps} on ${dateText(c.t)}`).join('; ');
  const text = [
    ...(moment ? momentNotes(moment, units) : []),
    `Chart of weight against reps on ${dateText(t)}, from ${plural(facts.days, 'training day')}.`,
    `High-water mark: ${corners}.`,
    `${covered} of ${plural(reached, 'weight and rep combination')} matched ${windowText(facts.window, t)}.`,
    `${facts.state === 'retired' ? 'Retired. ' : ''}Last done ${dateText(facts.lastT)}.`,
  ].join(' ');
  return { title, text };
}
