// Every lift on one chart. Lifts lie side by side along the two shores of a channel: the scale bar down the middle of
// the water is the weights, and reps rise away from it on both sides, so the high-water marks join into one coastline.
import { edgeAt } from '../engine';
import type { Coast, Workout } from '../types';
import { Sheet, stairs, type Box, type Step } from './draw';
import { coastFacts, dateText, dayOf, heightsOf, plural, tidelineDates, weightText, LATELY, type CoastFacts, type LiftFacts } from './facts';
import type { Faces } from './fonts';
import { PALETTES, SPECS, frame, hasRose, key, rhumbs, rose, recordHasLand, roseEnd, roseNotes, tideRecord, water, waterKey, type KeyEntry, type Kind, type Palette, type Request } from './furniture';

interface Design {
  limit: number; channels: number; foot: number; strip: number; pad: number; top: number;
  title: number[]; note: number; rose: number; scale: number; key: number;
  /** Land kept free for names on each side of a channel. */
  names: number; nameSizes: number[]; sub: number; tidelines: number; points: number;
}
const DESIGNS: Record<Kind, Design> = {
  story: { limit: 20, channels: 2, foot: 262, strip: 150, pad: 36, top: 122, title: [150, 130, 112, 96], note: 27, rose: 158, scale: 20, key: 20, names: 120, nameSizes: [25, 23, 21, 19], sub: 18, tidelines: 1, points: 260 },
  square: { limit: 10, channels: 1, foot: 158, strip: 100, pad: 28, top: 46, title: [104, 92, 80, 68], note: 23, rose: 98, scale: 18, key: 17.5, names: 100, nameSizes: [23, 21, 19, 17], sub: 16.5, tidelines: 1, points: 260 },
  print: { limit: 36, channels: 3, foot: 545, strip: 300, pad: 90, top: 130, title: [340, 300, 260], note: 62, rose: 390, scale: 40, key: 38, names: 164, nameSizes: [42, 38, 34], sub: 31, tidelines: 2, points: 500 },
};
const MAX_REPS = 26;

interface Bay { facts: LiftFacts; x: number; w: number }
interface Shore { bays: Bay[]; base: number; up: -1 | 1 }

export function coastPoster(faces: Faces, coast: Coast, workouts: Workout[], request: Request): string {
  const { kind, t, theme, caption, address, units, showBreaks } = request;
  const [spec, full, colours] = [SPECS[kind], DESIGNS[kind], PALETTES[theme]];
  const { u, band, bar } = spec;
  const sheet = new Sheet(spec.w, spec.h, faces, 1);
  const facts = coastFacts(coast, workouts, t, full.limit);
  const { shown } = facts;
  // A single day has no record to draw, so its room goes to the chart.
  const design = dayOf(facts.firstT) < dayOf(t) ? full : { ...full, foot: full.foot - full.strip, strip: 0 };
  const { pad, note } = design;
  const box = frame(sheet, spec, colours, address);
  const map: Box = { x: box.x + band + bar, y: box.y + bar * 1.6, w: box.w - (band + bar) * 2, h: box.h - bar * 1.6 - design.foot };
  const end = map.y + map.h;

  const left = map.x + pad;
  const roseAt = { x: map.x + map.w - pad - design.rose, y: map.y + design.top + design.rose * 1.12 - note, r: design.rose };
  const dated = hasRose(facts.trained);
  const textWidth = (dated ? roseAt.x - design.rose : map.x + map.w) - pad - left;
  const words = titleWords(facts, t, showBreaks);
  const title = sheet.fit(words.title, textWidth, 2, design.title, 'bold');
  const notes = words.notes.flatMap(text => sheet.wrap(text, textWidth, 4, { face: 'slant', size: note }));
  const captionLines = caption ? sheet.wrap(caption, textWidth, 2, { face: 'slant', size: note }) : [];
  const titleTop = map.y + design.top + note * 0.55;
  const notesTop = titleTop + title.size * 0.9 * title.lines.length + note * 0.75;
  const headerEnd = Math.max(notesTop + (notes.length + captionLines.length * 1.1) * note * 1.32 + note * 0.7, dated ? roseEnd(roseAt, design.key * 0.95, roseNotes(facts.trained, facts.newGround, t).length) + note * 0.3 : 0);

  sheet.rect(map, { fill: colours.land });
  rhumbs(sheet, colours, dated ? roseAt : { x: map.x + map.w, y: map.y }, map, 0.9 * u);

  if (shown.length) {
    const shoreCount = Math.min(design.channels * 2, shown.length === 1 ? 1 : 2 * Math.ceil(shown.length / 6));
    const channels = Math.ceil(shoreCount / 2);
    const best = Math.max(...shown.map(f => f.mark[0]!));
    const cap = Math.min(MAX_REPS, best);
    const spine = 7 * u;
    const space = (end - headerEnd) / channels;
    const row = Math.min(44 * u, (shoreCount === 1 ? space - design.names - spine : space / 2 - design.names - spine) / cap);
    const rows = partition(shown, shoreCount);
    const shores = rows.map((lifts, i): Shore => {
      const middle = end - (channels - Math.floor(i / 2) - 0.5) * space;
      const base = shoreCount === 1 ? end - spine : middle + (i % 2 ? spine : -spine);
      return { bays: spread(lifts, map), base, up: i % 2 ? 1 : -1 };
    });
    const lines = tidelineDates(facts.firstT, t, design.tidelines);
    for (const shore of shores) drawShore(sheet, colours, shore, { row, cap, spine, u, lines: lines.map(l => l.t), units, t }, design);
    for (const shore of shores) sideScale(sheet, colours, map, shore, { row, cap, over: best > cap, band, bar, u }, design.scale);
    foot(sheet, colours, facts, workouts, request, design, { x: map.x, y: end, w: map.w, h: design.foot }, { u, cap, best, line: lines.findLast(l => shown.some(f => { const old = heightsOf(edgeAt(f.lift, l.t), f.lift.weights); return old[0]! > 0 && old.some((h, i) => Math.min(h, cap) < Math.min(f.mark[i]!, cap)); }))?.label ?? null });
  }

  sheet.text(words.kicker, left, map.y + design.top - note * 0.2, { face: 'slant', size: note * 1.15, fill: colours.ink });
  title.lines.forEach((line, i) => sheet.text(line, left - title.size * 0.03, titleTop + title.size * (0.72 + i * 0.9), { face: 'bold', size: title.size, fill: colours.ink }));
  notes.forEach((line, i) => sheet.text(line, left, notesTop + note * (0.8 + i * 1.32), { face: 'slant', size: note, fill: colours.ink }));
  captionLines.forEach((line, i) => sheet.text(line, left, notesTop + note * (1.1 + (notes.length + i) * 1.32), { face: 'slant', size: note, fill: colours.soft }));
  if (dated) rose(sheet, colours, roseAt, facts.trained, facts.newGround, t, design.key * 0.95);
  sheet.rect(map, { fill: 'none', stroke: colours.ink, 'stroke-width': 1.6 * u });

  return sheet.finish(spec.size, `${words.title}, ${dateText(t)}`, describe(facts, t));
}

function titleWords(facts: CoastFacts, t: number, showBreaks = false): { kicker: string; title: string; notes: string[] } {
  const { shown, workouts, firstT, lastT, pause, wet, wetAnywhere } = facts;
  const stays = 'Every high-water mark stays where it was.';
  if (!shown.length) return { kicker: dateText(t), title: 'Nothing charted yet', notes: ['The chart starts with the first set that has a weight and a rep count.'] };
  const span = dayOf(firstT) === dayOf(lastT) ? dateText(firstT) : `${dateText(firstT)} to ${dateText(lastT)}`;
  const rule = shown.length > 1 ? 'Each stretch is one lift. Further from the middle bar means more reps.' : '';
  if (showBreaks && !wetAnywhere && pause && !pause.ongoing) {
    return {
      kicker: `Day ${pause.day} of a`, title: `${pause.days}-day\u00a0break`,
      notes: [`No workout between ${dateText(pause.from)} and ${dateText(pause.to)}. ${stays}`, `${plural(workouts, 'workout')} before it, from ${dateText(firstT)}.`, selectionWords(facts), rule].filter(Boolean),
    };
  }
  // A retired lift was put down while training went on, so it is not one that is waiting.
  const inUse = shown.filter(f => f.state !== 'retired').length;
  const told = Boolean(wetAnywhere) && shown.length > 1 && hasRose(facts.trained);
  const all = told && wet === inUse && inUse === shown.length;
  const some = selectionWords(facts, all);
  const lately = !told || (all && some) ? ''
    : wet === inUse ? (all ? 'All were trained lately.' : 'All in use were trained lately.')
    : `${wet} of the ${inUse}${inUse === shown.length ? '' : ' in use'} ${wet === 1 ? 'was' : 'were'} trained lately.`;
  return {
    kicker: 'A chart of', title: plural(shown.length, 'lift'),
    notes: [rule, `${rule ? '' : 'and every weight and rep count matched or beaten in '}${plural(workouts, 'workout')}, ${span}.`, [some, lately].filter(Boolean).join(' '), wetAnywhere ? '' : `Last workout ${dateText(lastT)}. ${stays}`].filter(Boolean),
  };
}

/** Which lifts are on the sheet, when it does not hold them all. `lately`: every one of them was trained lately, which is said of them and not of those left out. */
export function selectionWords({ shown, mapped, retired }: Pick<CoastFacts, 'shown' | 'mapped' | 'retired'>, lately = false): string {
  if (shown.length === mapped) return '';
  const inUse = mapped - retired;
  const gone = shown.filter(f => f.state === 'retired').length;
  const kept = shown.length - gone;
  const using = kept < inUse ? `The ${kept === 1 ? '' : `${kept} `}most trained of ${plural(inUse, 'lift')} in use`
    : inUse === 1 ? 'The one lift in use' : `All ${plural(inUse, 'lift')} in use`;
  const past = gone === retired ? (retired === 1 ? 'the one retired lift' : `all ${retired} retired lifts`) : `the ${gone === 1 ? '' : `${gone} `}most trained of ${retired} retired lifts`;
  if (gone) return kept ? `${using} and ${past}.` : `${past[0]!.toUpperCase()}${past.slice(1)}.`;
  return `${using}${lately ? ', all trained lately' : ''}.${retired ? ` ${plural(retired, 'retired lift')} ${retired === 1 ? 'is' : 'are'} not shown.` : ''}`;
}

/** What the sheet shows, in words, for the same lifts as on the sheet. */
export function coastWords(coast: Coast, workouts: Workout[], { kind, t, showBreaks }: Pick<Request, 'kind' | 't' | 'showBreaks'>): { title: string; text: string } {
  const facts = coastFacts(coast, workouts, t, DESIGNS[kind].limit);
  return { title: `${titleWords(facts, t, showBreaks).title}, ${dateText(t)}`, text: describe(facts, t) };
}

/** A lift with many weights gets more shore, within limits, so that every name has room. */
const reach = (f: LiftFacts) => Math.min(20, f.lift.weights.length) + 10;

/** Splits the list, in order, into `count` runs of nearly equal length. */
function partition(lifts: LiftFacts[], count: number): LiftFacts[][] {
  const sums = [0];
  for (const f of lifts) sums.push(sums.at(-1)! + reach(f));
  const n = lifts.length;
  const cost = Array.from({ length: count + 1 }, () => new Array<number>(n + 1).fill(Infinity));
  const cut = Array.from({ length: count + 1 }, () => new Array<number>(n + 1).fill(0));
  cost[0]![0] = 0;
  for (let k = 1; k <= count; k++) {
    for (let i = k; i <= n; i++) {
      for (let j = k - 1; j < i; j++) {
        const total = cost[k - 1]![j]! + (sums[i]! - sums[j]!) ** 2;
        if (total < cost[k]![i]!) { cost[k]![i] = total; cut[k]![i] = j; }
      }
    }
  }
  const runs: LiftFacts[][] = [];
  for (let k = count, i = n; k > 0; k--) { const j = cut[k]![i]!; runs.unshift(lifts.slice(j, i)); i = j; }
  return runs;
}

function spread(lifts: LiftFacts[], map: Box): Bay[] {
  const total = lifts.reduce((sum, f) => sum + reach(f), 0);
  let x = map.x;
  return lifts.map(facts => {
    const bay = { facts, x, w: reach(facts) / total * map.w };
    x += bay.w;
    return bay;
  });
}

interface Scale { row: number; cap: number; spine: number; u: number; lines: number[]; units: Request['units']; t: number }

function drawShore(sheet: Sheet, colours: Palette, { bays, base, up }: Shore, scale: Scale, design: Design) {
  const { row, cap, spine, u } = scale;
  const stepsOf = (heights: (f: LiftFacts) => number[]): Step[] => bays.flatMap(({ facts, x, w }) => {
    const all = heights(facts);
    return all.map((h, i) => ({ x0: x + w * i / all.length, x1: x + w * (i + 1) / all.length, h: Math.min(h, cap) * row }));
  });
  const radius = Math.min(row * 1.6, 11 * u);
  const mark = stepsOf(f => f.mark);
  const shape = stairs(sheet, mark, base, up, radius, true);
  sheet.path(shape, { fill: colours.shore });
  const retired = bays.filter(b => b.facts.state === 'retired');
  if (retired.length) {
    sheet.clip(shape, () => retired.forEach(b => sheet.rect({ x: b.x, w: b.w, y: up < 0 ? base - cap * row : base, h: cap * row }, { fill: colours.muted })));
  }
  water(sheet, colours, stepsOf(f => f.tide), base, up, radius, 4.4 * u, 1.2 * u);

  for (const { facts, x, w } of bays) {
    const column = w / facts.lift.weights.length;
    for (const { column: c, reps, sets, wet } of facts.soundings) {
      if (reps > cap) continue;
      const r = Math.min(row, column) * Math.min(0.4, 0.13 + 0.035 * Math.sqrt(sets));
      sheet.circle(x + (c + 0.5) * column, base + up * (reps - 0.5) * row, r, { fill: wet ? colours.waterInk : colours.shoreInk, opacity: wet ? 0.85 : 0.6 });
    }
  }
  scale.lines.forEach((when, i) => {
    const all = stepsOf(f => heightsOf(edgeAt(f.lift, when), f.lift.weights));
    const dashes = (i === scale.lines.length - 1 ? [7, 4] : [2, 3]).map(d => d * u).join(' ');
    let from = 0;
    for (const { facts } of bays) {
      const old = all.slice(from, from += facts.lift.weights.length);
      if (!old.some(s => s.h > 0)) continue;
      sheet.path(stairs(sheet, old, base, up, radius, false, false), { fill: 'none', stroke: colours.ink, 'stroke-width': 1.1 * u, 'stroke-dasharray': dashes, opacity: 0.75 });
    }
  });
  sheet.path(stairs(sheet, mark, base, up, radius, false), { fill: 'none', stroke: colours.ink, 'stroke-width': 3.4 * u, 'stroke-linejoin': 'round' });

  for (const { facts, x, w } of bays) {
    const column = w / facts.lift.weights.length;
    const y = up < 0 ? base : base - spine;
    sheet.rect({ x, y, w, h: spine }, { fill: colours.pale });
    for (let i = 0; i < facts.lift.weights.length; i += 2) sheet.rect({ x: x + i * column, y, w: column, h: spine }, { fill: colours.ink });
    sheet.rect({ x, y, w, h: spine }, { fill: 'none', stroke: colours.ink, 'stroke-width': u });
    nameBay(sheet, colours, { facts, x, w }, { base, up }, scale, design);
  }
  const limits = bays.slice(1).map((b): [number, number, number, number] => [b.x, base, b.x, base + up * (cap * row + design.names * 0.8)]);
  sheet.lines(limits, { stroke: colours.ink, 'stroke-width': u, 'stroke-dasharray': `${1.5 * u} ${4 * u}`, opacity: 0.7 });
}

const fitsWords = (sheet: Sheet, text: string, size: number, width: number) => text.split(' ').every(word => sheet.measure(word, { face: 'bold', size }) <= width);

/** The name sits on dry land, as close to its own shore as the ground allows. */
function nameBay(sheet: Sheet, colours: Palette, { facts, x, w }: Bay, { base, up }: Pick<Shore, 'base' | 'up'>, scale: Scale, design: Design) {
  const { row, cap, u, units } = scale;
  const pad = 7 * u;
  const width = w - pad * 2;
  const { weights } = facts.lift;
  const [low, high] = [weightText(weights[0]!, units), weightText(weights.at(-1)!, units)];
  const wet = facts.tide[0]! > 0;
  const sub = sheet.wrap(wet ? (low === high ? `${low} ${units}` : `${low} to ${high} ${units}`) : `Last done ${dateText(facts.lastT)}`, width, 2, { size: design.sub });
  const gap = 15 * u;
  const room = design.names - gap - sub.length * design.sub * 1.12;
  const { lines, size } = design.nameSizes.map(s => sheet.fit(facts.lift.title, width, 3, [s], 'bold'))
    .find((name, i, all) => i === all.length - 1 || (name.lines.length <= 3 && !name.lines.at(-1)!.endsWith('\u2026') && name.lines.length * name.size * 1.02 <= room && fitsWords(sheet, facts.lift.title, name.size, width)))!;
  const block = Math.max(...lines.map(l => sheet.measure(l, { face: 'bold', size })), ...sub.map(l => sheet.measure(l, { size: design.sub })));
  const height = lines.length * size * 1.02 + sub.length * design.sub * 1.12;

  const column = w / weights.length;
  const shoreUnder = (from: number, to: number) => Math.max(...facts.mark.map((h, i) => (x + (i + 1) * column > from && x + i * column < to ? Math.min(h, cap) : 0)));
  const [atLeft, atRight] = [shoreUnder(x, x + pad * 2 + block), shoreUnder(x + w - pad * 2 - block, x + w)];
  const right = atRight < atLeft;
  const near = base + up * ((right ? atRight : atLeft) * row + gap);
  let y = up < 0 ? near - height : near;
  const place = { anchor: right ? 'end' : 'start' } as const;
  const at = right ? x + w - pad : x + pad;
  for (const line of lines) { sheet.text(line, at, y + size * 0.8, { ...place, face: 'bold', size, fill: colours.ink }); y += size * 1.02; }
  for (const line of sub) { sheet.text(line, at, y + design.sub * 0.86, { ...place, size: design.sub, fill: colours.soft }); y += design.sub * 1.12; }
}

/** Reps, counted outwards from mid-channel on both borders. */
function sideScale(sheet: Sheet, colours: Palette, map: Box, { base, up }: Shore, g: { row: number; cap: number; over: boolean; band: number; bar: number; u: number }, size: number) {
  const { row, cap, over, band, bar, u } = g;
  for (const [x, text] of [[map.x - bar, map.x - bar - band / 2], [map.x + map.w, map.x + map.w + bar + band / 2]] as const) {
    const span = (from: number, to: number) => ({ x, y: Math.min(base + up * from * row, base + up * to * row), w: bar, h: (to - from) * row });
    sheet.rect(span(0, cap), { fill: colours.pale });
    for (let reps = 0; reps < cap; reps += 10) sheet.rect(span(reps, Math.min(cap, reps + 5)), { fill: colours.ink });
    sheet.rect(span(0, cap), { fill: 'none', stroke: colours.ink, 'stroke-width': 1.2 * u });
    const every = row * 5 > size * 1.15 ? 5 : 10;
    const label = (reps: number, words = String(reps)) => sheet.text(words, text, base + up * (reps - 0.5) * row + size * 0.36, { size, fill: colours.ink, anchor: 'middle' });
    for (let reps = every; reps <= cap && !(over && (cap - reps) * row < size); reps += every) label(reps);
    if (over) label(cap, `${cap}+`);
  }
}

function foot(sheet: Sheet, colours: Palette, facts: CoastFacts, workouts: Workout[], request: Request, design: Design, box: Box, g: { u: number; cap: number; best: number; line: string | null }) {
  const { shown } = facts;
  const days = blueDays(shown);
  const size = design.key;
  const record = design.strip > 0;
  // New ground is a colour of the rose alone, which says so itself.
  const entries: KeyEntry[] = [
    { fill: colours.ink, sign: 'line', text: 'Best so far' },
    ...waterKey(colours, days && `${LATELY.blue(days, request.t)}${days.includes(' ') ? ', by lift' : ''}`, record),
    ...(recordHasLand(shown.map(f => f.lift), facts.firstT, request.t) ? [{ fill: colours.shore, text: LATELY.green }] : []),
    ...(shown.some(f => f.state === 'retired') ? [{ fill: colours.muted, text: 'Retired lift' }] : []),
    { fill: colours.land, text: 'Never done' },
  ];
  if (g.line) entries.push({ fill: colours.ink, sample: '- -', text: g.line });
  const end = key(sheet, colours, entries, { x: box.x, y: box.y + size * 1.9, w: box.w }, size);
  const strip = { x: box.x, y: box.y + box.h - design.strip - size * 0.4, w: box.w, h: design.strip };
  tideRecord(sheet, colours, shown.map(f => f.lift), workouts, { from: facts.firstT, to: request.t }, strip, request.kind === 'square' ? 0.85 : g.u, design.points, request.showBreaks);
  if (request.kind !== 'print') return;

  const small = 33;
  const over = g.best > g.cap ? ` Marks above ${g.cap} reps are drawn at ${g.cap}.` : '';
  sheet.wrap(`Each lift is a stretch of shore. The scale bar in mid-channel has one block for each weight used, lightest on the left, and reps count outwards from it on both sides. The heavy line is the high-water mark, which never moves back. Dots are where sets were logged, larger for more sets.${hasRose(facts.trained) ? ' In the rose, one turn is a year, the latest year is outside, and one tick is a training day.' : ''}${over}`, box.w, 4, { size: small })
    .forEach((line, i) => sheet.text(line, box.x, end + small * 2 + i * small * 1.32, { size: small, fill: colours.ink }));
}

/** How many days blue reaches back, over the lifts that have any: "14", or "14 to 21". Empty when none has. */
export function blueDays(shown: Pick<LiftFacts, 'tide' | 'window'>[]): string {
  const windows = shown.filter(f => f.tide[0]! > 0).map(f => f.window);
  return [...new Set(windows.length ? [Math.min(...windows), Math.max(...windows)] : [])].join(' to ');
}

function describe(facts: CoastFacts, t: number): string {
  if (!facts.shown.length) return `No set with a weight and a rep count by ${dateText(t)}.`;
  const lifts = facts.shown.map(f => `${f.lift.title}: ${f.state === 'retired' ? 'retired' : f.tide[0]! > 0 ? 'trained lately' : `not trained lately${f.mixed ? ' with weight' : ''}`}, last done ${dateText(f.lastDone)}`).join('; ');
  return `Chart of ${plural(facts.shown.length, 'lift')} on ${dateText(t)}, from ${plural(facts.workouts, 'workout')}. ${facts.wet} trained lately. ${lifts}.`;
}
