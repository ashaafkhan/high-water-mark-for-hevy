// Draws one frame. Holds no state: the same scene always gives the same picture. What has to last lives in the scene.
import type { Corner, Engine, MapOptions } from '../types';
import { dateText, setText, weightNumber } from './format';
import { endsOf, tidelines, type Chart, type Frame, type Tideline } from './frame';
import { cellOfCorner, centreOf, colOf, cornerOfCell, cornerRadius, insetStair, rowOf, showsFigures, stairPoints, xOf, yOf, type Box, type Cell, type Layout, type Point } from './geometry';
import { figures, lettering, type Theme } from './theme';

export interface Crosshair { cell: Cell; /** A finger hides the axes, so touch adds a tag above it. */ touch: boolean }
export interface Scene {
  chart: Chart; frame: Frame; layout: Layout; options: MapOptions; engine: Engine; theme: Theme; crosshair: Crosshair | null;
  /** Device pixels per CSS pixel. */
  ratio: number;
  /** The border and labels of a small map are already on the canvas and still true, so only its inside is painted. */
  insideOnly?: boolean;
  /** Where the names of the grounds stood last time. Each stays there while it still fits, so that none hops in a replay. */
  words?: WordSpots;
}
type GroundName = 'never done' | 'lately' | 'before' | 'retired';
export type WordSpots = Map<GroundName, Spot>;
type Ctx = CanvasRenderingContext2D;

/** Adds a staircase with rounded corners to a new path. Closed paths run back along the baseline. `inset` pulls it back from the shore. */
function traceStair(ctx: Ctx, layout: Layout, h: readonly number[], closed: boolean, inset = 0): boolean {
  const points = insetStair(stairPoints(layout, h), inset);
  ctx.beginPath();
  const first = points[0];
  if (!first) return false;
  const radius = cornerRadius(layout);
  ctx.moveTo(first[0], first[1]);
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    const next = points[i + 1];
    if (!next) { ctx.lineTo(x, y); break; }
    const [px, py] = points[i - 1]!;
    const before = Math.abs(x - px) + Math.abs(y - py);
    const after = Math.abs(next[0] - x) + Math.abs(next[1] - y);
    ctx.arcTo(x, y, next[0], next[1], Math.min(radius, before / 2, after / 2));
  }
  if (closed) {
    ctx.lineTo(first[0], yOf(layout, 0));
    ctx.closePath();
  }
  return true;
}

function clipToPlot(ctx: Ctx, { plot }: Layout, spill = 0): void {
  ctx.beginPath();
  ctx.rect(plot.x - spill, plot.y - spill, plot.w + spill * 2, plot.h + spill * 2);
  ctx.clip();
}

/** Text with a rim of the colour under it, so lines never cut through letters. */
function rimmed(ctx: Ctx, text: string, x: number, y: number, ink: string, under: string, rim = 4): void {
  ctx.lineJoin = 'round';
  ctx.lineWidth = rim;
  ctx.strokeStyle = under;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
}

const landColour = ({ frame, theme }: Scene) => (frame.retired ? theme.retired : theme.shore);

/** Ground the latest day reached for the first time. */
const isNew = ({ before, edgeHeights }: Frame, { col, row }: Cell) => before !== null && row >= before[col]! && row < edgeHeights[col]!;

/** The colour painted at a cell. */
export function colourAt(scene: Scene, { col, row }: Cell): string {
  const { frame, theme } = scene;
  if (isNew(frame, { col, row })) return theme.accent;
  if (row < (frame.tideHeights[col] ?? 0)) return theme.deep;
  return row < (frame.edgeHeights[col] ?? 0) ? landColour(scene) : theme.land;
}

/** One logged spot: how many sets, and whether it belongs to the latest day or is new ground of that day. */
interface Sounding { x: number; y: number; n: number; wet: boolean; latest: boolean; fresh: boolean; /** Half the space it takes. */ w: number; h: number }

const figureSize = ({ big, cw, ch }: Layout) => Math.min(big ? 16 : 13.5, ch * 0.95, cw * 0.95);
const dotSize = (n: number, { cw, ch }: Layout) => Math.min(1.1 + Math.sqrt(n) * 0.55, cw * 0.46, ch * 0.48);

/** Every count in view. Lines are drawn around them, never through. */
function soundings({ chart, frame, layout, options }: Scene): Sounding[] {
  if (layout.compact || !options.showMarks) return [];
  const { plot } = layout;
  const rows = chart.grid.rows.length;
  const total = new Uint16Array(rows * chart.grid.cols.length);
  const kind = new Uint8Array(total.length);
  for (let i = 0; i < frame.seen; i++) {
    const at = chart.col[i]! * rows + chart.row[i]!;
    total[at]!++;
    kind[at] = i >= frame.latestFrom ? 2 : i >= frame.tideFrom ? 1 : 0;
  }
  const digits = showsFigures(layout);
  const size = figureSize(layout);
  const found: Sounding[] = [];
  total.forEach((n, at) => {
    if (n === 0) return;
    const [col, row] = [Math.floor(at / rows), at % rows];
    const { x, y } = centreOf(layout, { col, row });
    if (x < plot.x || x > plot.x + plot.w || y < plot.y || y > plot.y + plot.h) return;
    const latest = kind[at] === 2;
    const r = dotSize(n, layout) + 1.5;
    // Figures of this face are a little under half as wide as they are high.
    const [w, h] = digits ? [String(n).length * size * 0.22 + 2, size * 0.42 + 1] : [r, r];
    found.push({ x, y, n, latest, wet: kind[at] !== 0, fresh: latest && isNew(frame, { col, row }), w, h });
  });
  return found;
}

/** Limits drawing to the map without its counts. */
function clipAround(ctx: Ctx, { plot }: Layout, counts: readonly Sounding[]): void {
  ctx.beginPath();
  ctx.rect(plot.x, plot.y, plot.w, plot.h);
  for (const { x, y, w, h } of counts) ctx.rect(x - w, y - h, w * 2, h * 2);
  ctx.clip('evenodd');
}

/** Ground of a retired lift is ruled like unsurveyed land, so it does not depend on a shade alone. */
function paintRuling(ctx: Ctx, scene: Scene, counts: readonly Sounding[]): void {
  const { frame, layout, theme } = scene;
  const { plot, compact } = layout;
  ctx.save();
  traceStair(ctx, layout, frame.edgeHeights, true);
  ctx.clip();
  clipAround(ctx, layout, counts);
  ctx.beginPath();
  for (let x = plot.x - plot.h; x < plot.x + plot.w; x += compact ? 5 : 9) {
    ctx.moveTo(x, plot.y + plot.h);
    ctx.lineTo(x + plot.h, plot.y);
  }
  ctx.globalAlpha = 0.4;
  ctx.lineWidth = 0.75;
  ctx.strokeStyle = theme['retired-ink'];
  ctx.stroke();
  ctx.restore();
}

/** Bands of shading that follow the shore and pale towards open water, as an engraver would cut them. Fills, not clipped strokes: replay needs them cheap. */
function paintWater(ctx: Ctx, { frame, layout, theme }: Scene): void {
  const columns = frame.tideHeights.findLastIndex(h => h > 0) + 1;
  const bands = layout.compact ? theme.waters.filter((_, i) => i % 2 === 0) : theme.waters;
  // A small tide keeps some open water in the middle.
  const band = Math.min(layout.compact ? 3 : layout.big ? 7.5 : 5, columns * layout.cw * 0.09, frame.tideHeights[0]! * layout.ch * 0.09);
  [...bands, theme.deep].forEach((colour, i) => {
    if (!traceStair(ctx, layout, frame.tideHeights, true, i * band)) return;
    ctx.fillStyle = colour;
    ctx.fill();
  });
}

function paintGround(ctx: Ctx, scene: Scene, counts: readonly Sounding[]): void {
  const { frame, layout, theme, chart } = scene;
  const { plot, compact, big } = layout;
  if (!compact) {
    ctx.beginPath();
    chart.grid.rows.forEach((reps, row) => {
      if (reps % 5 || row >= chart.grid.denseRows) return;
      const y = yOf(layout, row + 1);
      ctx.moveTo(plot.x, y);
      ctx.lineTo(plot.x + plot.w, y);
    });
    ctx.lineWidth = 0.75;
    ctx.strokeStyle = theme.grid;
    ctx.stroke();
  }
  if (!traceStair(ctx, layout, frame.edgeHeights, true)) return;
  ctx.fillStyle = landColour(scene);
  ctx.fill();
  if (frame.retired) paintRuling(ctx, scene, counts);
  if (!frame.tideHeights[0]) return;
  paintWater(ctx, scene);
  traceStair(ctx, layout, frame.tideHeights, false);
  ctx.lineWidth = compact ? 1 : big ? 1.5 : 1.25;
  ctx.strokeStyle = theme.coast;
  ctx.stroke();
  paintNewGround(ctx, scene);
}

/** Fills what the latest day added to the map, inside the rounded line. */
function paintNewGround(ctx: Ctx, { frame, layout, theme }: Scene): void {
  const { before, edgeHeights } = frame;
  if (!before) return;
  ctx.save();
  ctx.beginPath();
  edgeHeights.forEach((h, col) => {
    const old = before[col]!;
    if (h > old) ctx.rect(xOf(layout, col), yOf(layout, h), layout.cw, (h - old) * layout.ch);
  });
  ctx.clip();
  traceStair(ctx, layout, edgeHeights, true);
  ctx.fillStyle = theme.accent;
  ctx.fill();
  ctx.restore();
}

type Label = { text: string; x: number; y: number; upright: boolean; under: Cell; box: Box };
/** A stretch where a line goes straight down. */
interface Drop { x: number; top: number; bottom: number }
/** Upright labels closer than this would read as one. */
const LABEL_GAP = 14;

function dropsOf(layout: Layout, h: readonly number[]): Drop[] {
  const points = stairPoints(layout, h);
  return points.flatMap(([x, bottom], p) => (p > 0 && points[p - 1]![0] === x ? [{ x, top: points[p - 1]![1], bottom }] : []));
}

/** Room for a date up a drop, from the lightest reps, never on the high-water mark or on a stretch that has its label. */
function placeUpright(ctx: Ctx, { frame, layout }: Scene, drops: readonly Drop[], text: string, placed: readonly Label[], avoid: readonly Box[]): Label | null {
  const { plot, cw, ch } = layout;
  const length = ctx.measureText(text).width + 10;
  const mark = frame.edgeHeights;
  for (const { x, top, bottom } of [...drops].reverse()) {
    if (x < plot.x + 8 || x > plot.x + plot.w - 8 || placed.some(o => o.upright && Math.abs(o.x - x) < LABEL_GAP)) continue;
    const right = Math.round((x - xOf(layout, 0)) / cw);
    const markTop = yOf(layout, mark[right - 1]!);
    const markBottom = yOf(layout, mark[right] ?? 0);
    const shared = markTop < bottom && markBottom > top && markBottom > markTop;
    const low = Math.min(shared ? markTop - 6 : bottom, plot.y + plot.h);
    const box = { x: x - 7, y: low - length, w: 14, h: length };
    if (box.y < Math.max(top, plot.y) || touches([...avoid, ...placed.map(o => o.box)], box)) continue;
    return { text, x, y: low - 6, upright: true, box, under: { col: right - 1, row: Math.floor((yOf(layout, 0) - low + length / 2) / ch) } };
  }
  return null;
}

/** Room for a date along a level stretch, centred on a column or on the line between two, wherever no count is touched. */
function placeLevel(ctx: Ctx, scene: Scene, h: readonly number[], text: string, placed: readonly Label[], avoid: readonly Box[]): Label | null {
  const { frame, layout } = scene;
  const { plot, cw } = layout;
  const length = ctx.measureText(text).width + 10;
  const bottomOfPlot = plot.y + plot.h;
  const mark = frame.edgeHeights;
  for (let half = h.length * 2 - 1; half >= 1; half--) {
    const x = xOf(layout, half / 2);
    const from = Math.floor((x - length / 2 - xOf(layout, 0)) / cw);
    const to = Math.floor((x + length / 2 - xOf(layout, 0)) / cw);
    const level = h[from];
    if (!level) continue;
    const y = yOf(layout, level);
    if (x - length / 2 < plot.x || x + length / 2 > plot.x + plot.w || y < plot.y + 6 || y > bottomOfPlot - 6) continue;
    let free = true;
    for (let col = from; col <= to; col++) if (h[col] !== level || mark[col]! <= level) free = false;
    const box = { x: x - length / 2, y: y - 7, w: length, h: 14 };
    if (!free || countsNear(scene, x - length / 2, y - 6, length, 12) > 0 || touches([...avoid, ...placed.map(o => o.box)], box)) continue;
    return { text, x: x - length / 2 + 5, y, upright: false, box, under: { col: from, row: level } };
  }
  return null;
}

/** The parts of the drops that every one of these lines runs down together. */
function sharedDrops(layout: Layout, lines: readonly Tideline[]): Drop[] {
  return lines.map(line => dropsOf(layout, line.heights)).reduce((all, drops) => all.flatMap(a => drops
    .filter(b => Math.abs(a.x - b.x) < 0.5)
    .map(b => ({ x: a.x, top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) }))
    .filter(shared => shared.bottom > shared.top)));
}

/**
 * Writes each date on its own line: up a drop first, then along a level stretch, in full or as the year alone.
 * A line that has only a drop shared with a line already named gets one label with it, because two dates end to end read as a range.
 */
function placeLabels(ctx: Ctx, scene: Scene, lines: readonly Tideline[], avoid: readonly Box[]): Label[] {
  const groups: { lines: Tideline[]; label: Label }[] = [];
  const ways = (years: number[]) => [endsOf(years), endsOf(years).replace(/^Ends? of /, '')];
  const first = <T>(texts: string[], place: (text: string) => T | null) => texts.reduce<T | null>((found, text) => found ?? place(text), null);
  for (const line of lines) {
    const placed = groups.map(g => g.label);
    const own = first(ways(line.years), text => placeUpright(ctx, scene, dropsOf(scene.layout, line.heights), text, placed, avoid) ?? placeLevel(ctx, scene, line.heights, text, placed, avoid));
    if (own) {
      groups.push({ lines: [line], label: own });
      continue;
    }
    for (const group of groups) {
      const together = [...group.lines, line];
      const others = placed.filter(label => label !== group.label);
      const label = first(ways(together.flatMap(l => l.years)), text => placeUpright(ctx, scene, sharedDrops(scene.layout, together), text, others, avoid));
      if (!label) continue;
      Object.assign(group, { lines: together, label });
      break;
    }
  }
  return groups.map(g => g.label);
}

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const touches = (boxes: readonly Box[], box: Box) => boxes.some(b => overlap(b, box));

/** The picked cell's outline, or null when nothing on this map is picked. */
function pickBox({ chart, layout, options: { selected } }: Scene): Box | null {
  const { cols, rows } = chart.grid;
  // A pick kept from another lift may lie off this map.
  if (!selected || selected.kg > (cols.at(-1) ?? 0) + 0.05 || selected.reps > rows.at(-1)!) return null;
  const { x, y } = centreOf(layout, cellOfCorner(chart.grid, selected));
  const w = Math.max(layout.cw, 12);
  const h = Math.max(layout.ch, 12);
  return { x: x - w / 2, y: y - h / 2, w, h };
}

/** How many figures or dots a box would touch. */
function countsNear({ chart, frame, layout }: Scene, x: number, y: number, w: number, h: number): number {
  const seen = new Set<number>();
  for (let i = 0; i < frame.seen; i++) {
    const cell = { col: chart.col[i]!, row: chart.row[i]! };
    const at = centreOf(layout, cell);
    if (at.x > x - 5 && at.x < x + w + 5 && at.y > y - 6 && at.y < y + h + 6) seen.add(cell.col * 1000 + cell.row);
  }
  return seen.size;
}
/** Gives the room its lines and labels take, for the names of the grounds to keep clear of. */
function paintTidelines(ctx: Ctx, scene: Scene, counts: readonly Sounding[], avoid: readonly Box[]): Box[] {
  const { chart, frame, layout, theme } = scene;
  const lines = tidelines(chart, frame);
  const dashes = [[1.5, 3], [4, 3], [9, 3.5]].slice(-lines.length);
  const ink = frame.retired ? theme['retired-ink'] : theme.ink;
  ctx.save();
  clipAround(ctx, layout, counts);
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 1.1;
  ctx.strokeStyle = ink;
  lines.forEach((line, i) => {
    if (!traceStair(ctx, layout, line.heights, false)) return;
    ctx.setLineDash(dashes[i]!);
    ctx.stroke();
  });
  ctx.restore();

  ctx.font = figures(theme, layout.big ? 13 : 11.5, 700);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const labels = placeLabels(ctx, scene, lines, avoid);
  for (const { text, x, y, upright, under } of labels) {
    ctx.save();
    ctx.translate(x, y);
    if (upright) ctx.rotate(-Math.PI / 2);
    rimmed(ctx, text, 0, 0.5, ink, colourAt(scene, under), 5);
    ctx.restore();
  }
  return [...labels.map(label => label.box), ...lines.flatMap(line => boxesOfStair(stairPoints(layout, line.heights)))];
}

/** One thin box for each straight part of a staircase. */
const boxesOfStair = (points: readonly Point[]): Box[] => points.slice(1).map(([x, y], i) => {
  const [px, py] = points[i]!;
  return { x: Math.min(x, px) - 2, y: Math.min(y, py) - 2, w: Math.abs(x - px) + 4, h: Math.abs(y - py) + 4 };
});

function paintHighWater(ctx: Ctx, scene: Scene): void {
  const { frame, layout, theme } = scene;
  if (!traceStair(ctx, layout, frame.edgeHeights, false)) return;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  const width = (layout.compact ? 2 : layout.big ? 3.5 : 3) * (frame.retired ? 0.6 : 1);
  ctx.lineWidth = width;
  ctx.strokeStyle = frame.retired ? theme['retired-ink'] : theme.ink;
  ctx.stroke();
  const { before } = frame;
  if (!before) return;
  // The stretch of the line that the latest day moved.
  ctx.save();
  ctx.beginPath();
  frame.edgeHeights.forEach((h, col) => {
    const old = before[col]!;
    if (h <= old) return;
    ctx.rect(xOf(layout, col) - width, yOf(layout, h) - width, layout.cw + width * 2, (h - old) * layout.ch + width);
  });
  ctx.clip();
  traceStair(ctx, layout, frame.edgeHeights, false);
  ctx.lineWidth = width + 0.5;
  ctx.strokeStyle = theme.accent;
  ctx.stroke();
  ctx.restore();
}

/** Counts of the latest day are bold with a line under them, or a ringed dot. On new ground they are pale. */
function paintCounts(ctx: Ctx, { frame, layout, theme }: Scene, counts: readonly Sounding[]): void {
  const digits = showsFigures(layout);
  const size = figureSize(layout);
  const fonts = [figures(theme, size), figures(theme, size, 700)] as const;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1.5;
  for (const latest of [false, true]) {
    if (digits) ctx.font = fonts[latest ? 1 : 0];
    for (const { x, y, n, wet, fresh, w, ...count } of counts) {
      if (count.latest !== latest) continue;
      const ink = fresh ? theme.paper : wet ? theme['count-wet'] : frame.retired ? theme['retired-ink'] : theme.count;
      ctx.fillStyle = ink;
      if (digits) {
        ctx.fillText(String(n), x, y + size * 0.06);
        if (latest) ctx.fillRect(x - w + 1, y + size * 0.46, w * 2 - 2, Math.max(1.5, size * 0.11));
        continue;
      }
      ctx.beginPath();
      ctx.arc(x, y, dotSize(n, layout), 0, Math.PI * 2);
      ctx.fill();
      if (!latest) continue;
      ctx.beginPath();
      ctx.arc(x, y, dotSize(n, layout) + 2.5, 0, Math.PI * 2);
      ctx.strokeStyle = ink;
      ctx.stroke();
    }
  }
}

/** The day each corner of the high-water mark was set, written on the land beside it where there is room. `told` is the corner the tag dates. */
function cornerDates(ctx: Ctx, scene: Scene, avoid: readonly Box[], told: Cell | undefined): (Box & { lines: string[]; fresh: boolean })[] {
  const { chart, frame, layout, theme } = scene;
  const { plot, cw } = layout;
  if (!layout.big) return [];
  const size = 13;
  ctx.font = figures(theme, size);
  const placed: (Box & { lines: string[]; fresh: boolean })[] = [];
  const clear = (b: Box) => b.x >= plot.x + 4 && b.x + b.w <= plot.x + plot.w - 2 && b.y >= 3 && b.y + b.h <= plot.y + plot.h
    && ![...avoid, ...placed].some(o => overlap({ x: o.x - 5, y: o.y - 2, w: o.w + 10, h: o.h + 4 }, b))
    && frame.edgeHeights.every((h, col) => xOf(layout, col + 1) < b.x - 3 || xOf(layout, col) > b.x + b.w + 3 || yOf(layout, h) >= b.y + b.h + 2);
  const corners = frame.edge.flatMap(corner => {
    const event = chart.lift.events.findLast(e => e.t <= frame.t && e.corner.kg === corner.kg && e.corner.reps === corner.reps);
    return event ? [{ corner, t: event.t }] : [];
  });
  for (const { corner, t } of corners.sort((a, b) => b.t - a.t)) {
    const { col, row } = cellOfCorner(chart.grid, corner);
    if (told?.col === col && told.row === row) continue;
    const x = xOf(layout, col + 1);
    const step = yOf(layout, row + 1);
    // A corner moved out of view takes its date along. One close to the top may write in the margin.
    if (x < plot.x || x > plot.x + plot.w + 1 || step < plot.y || step > plot.y + plot.h) continue;
    const text = dateText(t);
    const cut = text.lastIndexOf(' ');
    // On one line, or with the year underneath where the step is narrow.
    for (const lines of [[text], [text.slice(0, cut), text.slice(cut + 1)]]) {
      const [w, h] = [Math.max(...lines.map(l => ctx.measureText(l).width)), lines.length * size];
      const y = step - h - 5;
      const spot = [x + 6, x - w - 6, x - w / 2, x - cw + 4].map(left => ({ x: left, y, w, h })).find(clear);
      if (!spot) continue;
      placed.push({ ...spot, lines, fresh: isNew(frame, { col, row }) });
      break;
    }
  }
  return placed;
}
function paintDates(ctx: Ctx, { frame, theme }: Scene, dates: ReturnType<typeof cornerDates>): void {
  if (dates.length === 0) return;
  ctx.font = figures(theme, 13);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const { x, y, h, lines, fresh } of dates) {
    ctx.fillStyle = fresh ? theme.accent : frame.retired ? theme['retired-ink'] : theme.ink;
    lines.forEach((line, i) => ctx.fillText(line, x, y + (h / lines.length) * (i + 0.5)));
  }
}

/** A ground with a name: in each column its rows from `low` up to `high`. */
interface Ground { name: GroundName; low: number[]; high: number[] }
/** How far a name stays from every change of colour. */
const SHORE_GAP = 6;

/** The grounds inside the mark. New ground is recent too, but it has its own colour. */
function innerGrounds({ frame: { before, edgeHeights, tideHeights, retired } }: Scene): Ground[] {
  const none = edgeHeights.map(() => 0);
  if (retired) return [{ name: 'retired', low: none, high: edgeHeights }];
  const wet = tideHeights.map((h, col) => Math.min(h, before?.[col] ?? h));
  return [{ name: 'lately', low: none, high: wet }, { name: 'before', low: tideHeights, high: edgeHeights }];
}

/** The clear stretches of a ground at the height of `y`, for a name `tall` px high. */
function stretches(layout: Layout, { low, high }: Ground, y: number, tall: number, avoid: readonly Box[]): { from: number; to: number }[] {
  const [top, bottom] = [y - tall / 2, y + tall / 2];
  const inside = (col: number) => yOf(layout, high[col]!) + SHORE_GAP <= top && yOf(layout, low[col]!) - SHORE_GAP >= bottom;
  const free: { from: number; to: number }[] = [];
  for (let col = 0; col < high.length; col++) {
    if (!inside(col)) continue;
    const start = col;
    while (col + 1 < high.length && inside(col + 1)) col++;
    let from = xOf(layout, start) + SHORE_GAP;
    const to = xOf(layout, col + 1) - SHORE_GAP;
    for (const box of avoid.filter(b => b.y < bottom && b.y + b.h > top && b.x < to && b.x + b.w > from).sort((a, b) => a.x - b.x)) {
      if (box.x > from) free.push({ from, to: box.x });
      from = Math.max(from, box.x + box.w);
    }
    if (to > from) free.push({ from, to });
  }
  return free;
}

/** The lowest row with room for the name, in the middle of its widest clear stretch. A name that still fits stays where it was. */
function placeName(scene: Scene, ground: Ground, width: number, size: number, avoid: readonly Box[]): Spot | null {
  const { layout, words } = scene;
  const tall = size * 1.1;
  const kept = words?.get(ground.name);
  if (kept && stretches(layout, ground, kept.y, tall, avoid).some(({ from, to }) => from <= kept.x - width / 2 && to >= kept.x + width / 2)) return kept;
  const { plot, ch } = layout;
  for (let y = plot.y + plot.h - SHORE_GAP - tall / 2; y > plot.y + tall / 2; y -= Math.min(ch / 2, size / 3)) {
    const [widest] = stretches(layout, ground, y, tall, avoid).sort((a, b) => (b.to - b.from) - (a.to - a.from));
    if (widest && widest.to - widest.from >= width) return { x: (widest.from + widest.to) / 2, y };
  }
  return null;
}

/** Writes on the map what its colours mean, each word on its own ground. A word without room is left out. */
function paintGroundNames(ctx: Ctx, scene: Scene, land: readonly Box[], inner: readonly Box[]): void {
  const { frame, layout, theme, words } = scene;
  if (layout.view.zoom > 1 || !frame.edgeHeights[0]) return;
  const size = layout.big ? 19 : 15;
  ctx.font = lettering(theme, size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = frame.retired ? theme['retired-ink'] : theme.ink;
  ctx.globalAlpha = 0.78;
  const write = (name: GroundName, spot: Spot | null) => {
    if (!spot) return void words?.delete(name);
    words?.set(name, spot);
    ctx.fillText(name, spot.x, spot.y);
  };
  write('never done', placeLandName(ctx, scene, size, land));
  for (const ground of innerGrounds(scene)) write(ground.name, placeName(scene, ground, ctx.measureText(ground.name).width + size * 0.6, size, inner));
  ctx.globalAlpha = 1;
}

/** Room for the name of the land in its largest clear corner, if there is one. */
function placeLandName(ctx: Ctx, { frame, layout, words }: Scene, size: number, avoid: readonly Box[]): Spot | null {
  const { plot } = layout;
  const width = ctx.measureText('never done').width + size * 1.6;
  const tall = size * 1.4;
  const taken = (x: number, y: number) => avoid.some(box => overlap(box, { x: x - width / 2, y: y - tall / 2, w: width, h: tall }));
  const kept = words?.get('never done');
  if (kept) {
    const lowest = Math.min(...frame.edgeHeights.map((h, col) => (xOf(layout, col + 1) > kept.x - width / 2 ? yOf(layout, h) : Infinity)), yOf(layout, 0));
    if (kept.y + tall / 2 <= lowest && !taken(kept.x, kept.y)) return kept;
  }
  let best = { x: 0, w: 0, h: 0, fit: 0 };
  for (let col = 1; col <= frame.edgeHeights.length; col++) {
    const x = xOf(layout, col);
    const w = plot.x + plot.w - x;
    const h = yOf(layout, frame.edgeHeights[col] ?? 0) - plot.y;
    const fit = Math.min(w / width, h / (size * 2.4), 2);
    if (fit > best.fit) best = { x, w, h, fit };
  }
  if (best.fit < 1) return null;
  const x = best.x + best.w / 2;
  const free = (at: number) => at - tall / 2 >= plot.y && at + tall / 2 <= plot.y + best.h && !taken(x, at);
  const wanted = plot.y + Math.min(best.h / 2, size * 2.2);
  let y = wanted;
  for (let step = 1; !free(y); step++) {
    if (step > 24) return null;
    y = wanted + Math.ceil(step / 2) * size * 0.5 * (step % 2 ? 1 : -1);
  }
  return { x, y };
}

/** The thin frame around a small map. */
function paintNeatline(ctx: Ctx, { frame, layout: { plot }, theme, ratio }: Scene): void {
  const snap = (v: number) => Math.round(v * ratio) / ratio;
  const half = 0.5 / ratio;
  ctx.lineWidth = 1;
  ctx.strokeStyle = frame.retired ? theme['retired-ink'] : theme.ink;
  ctx.strokeRect(snap(plot.x) + half, snap(plot.y) + half, snap(plot.w) - half * 2, snap(plot.h));
}

/** Black and white border bars: one per weight along the bottom, one per 5 reps up the side. */
function paintBorder(ctx: Ctx, scene: Scene): void {
  const { chart, layout, theme, ratio, frame } = scene;
  const { plot, compact, big } = layout;
  const { grid } = chart;
  const ink = frame.retired ? theme['retired-ink'] : theme.ink;
  const snap = (v: number) => Math.round(v * ratio) / ratio;
  const band = compact ? 3 : big ? 7 : 5;
  const right = plot.x + plot.w;
  const bottom = plot.y + plot.h;
  const bar = (a: number, b: number, dark: boolean, across: boolean) => {
    const [lo, hi] = across ? [plot.x, right] : [plot.y, bottom];
    const from = snap(Math.max(lo, Math.min(a, b)));
    const to = snap(Math.min(hi, Math.max(a, b)));
    if (to <= from) return;
    ctx.fillStyle = dark ? ink : theme.paper;
    if (across) ctx.fillRect(from, snap(bottom), to - from, band);
    else ctx.fillRect(snap(plot.x) - band, from, band, to - from);
  };
  grid.cols.forEach((_, col) => bar(xOf(layout, col), xOf(layout, col + 1), col % 2 === 0, true));
  grid.rows.forEach((reps, row) => {
    const dark = row < grid.denseRows ? Math.floor((reps - 1) / 5) % 2 === 0 : (row - grid.denseRows + Math.ceil(grid.denseRows / 5)) % 2 === 0;
    bar(yOf(layout, row), yOf(layout, row + 1), dark, false);
  });
  ctx.lineWidth = 1;
  ctx.strokeStyle = ink;
  const half = 0.5 / ratio;
  ctx.strokeRect(snap(plot.x) - band + half, snap(plot.y) + half, band, snap(plot.h));
  ctx.strokeRect(snap(plot.x) + half, snap(bottom) + half, snap(plot.w) - half * 2, band);
  if (compact) paintNeatline(ctx, scene);

  // Where rep counts begin to be skipped, the side bar is cut.
  if (!compact && grid.denseRows < grid.rows.length) {
    const y = yOf(layout, grid.denseRows);
    if (y > plot.y + 2 && y < bottom) {
      ctx.lineWidth = 1.5;
      for (const [colour, dy] of [[theme.land, 0], [ink, -2], [ink, 2]] as const) {
        ctx.strokeStyle = colour;
        ctx.beginPath();
        ctx.moveTo(plot.x - band - 3, y + dy + 2);
        ctx.lineTo(plot.x + 3, y + dy - 2);
        ctx.stroke();
      }
    }
  }
}

function paintAxisLabels(ctx: Ctx, scene: Scene): void {
  const { chart, layout, theme, options, crosshair, frame } = scene;
  const { plot, compact, big } = layout;
  const { grid } = chart;
  const size = compact ? 11 : big ? 15 : 13;
  const ink = frame.retired ? theme['retired-ink'] : theme.ink;
  const band = compact ? 3 : big ? 7 : 5;
  const baseline = plot.y + plot.h + band + size * 0.62 + 1;
  const side = plot.x - band - (compact ? 2 : 5);
  ctx.font = figures(theme, size, compact ? 500 : 700);
  ctx.fillStyle = ink;
  ctx.textBaseline = 'middle';

  if (compact) {
    const [lightest, heaviest] = [grid.cols[0], grid.cols.at(-1)];
    if (lightest === undefined || heaviest === undefined) return;
    ctx.textAlign = 'right';
    const top = `${weightNumber(heaviest, options.units)} ${options.units}`;
    const end = Math.max(Math.min(xOf(layout, grid.cols.length), plot.x + plot.w), plot.x + ctx.measureText(top).width);
    ctx.fillText(top, end, baseline);
    ctx.textAlign = 'left';
    const low = weightNumber(lightest, options.units);
    if (grid.cols.length > 1 && plot.x + ctx.measureText(low).width + 6 < end - ctx.measureText(top).width) ctx.fillText(low, plot.x, baseline);
    // The best rep count, level with the row it stands in.
    const best = Math.max(...frame.edgeHeights);
    ctx.textAlign = 'right';
    if (best > 0) ctx.fillText(String(grid.rows[best - 1]), side, Math.max(plot.y + size / 2, yOf(layout, best - 0.5)));
    return;
  }

  const hot = crosshair ? crosshair.cell : null;
  const plate = (text: string, x: number, y: number) => {
    const w = ctx.measureText(text).width + 8;
    ctx.fillStyle = ink;
    ctx.fillRect(x - w / 2, y - size * 0.68, w, size * 1.3);
    ctx.fillStyle = theme.land;
    ctx.fillText(text, x, y);
    ctx.fillStyle = ink;
  };

  ctx.textAlign = 'center';
  const names = grid.cols.map((kg, col) => ({ col, text: weightNumber(kg, options.units), x: xOf(layout, col + 0.5) }));
  const hotName = hot && names[hot.col];
  const reachOfFirst = names[0] ? ctx.measureText(names[0].text).width / 2 : 0;
  const gap = big ? 9 : 7;
  const reach = (n: { text: string }) => ctx.measureText(n.text).width / 2;
  // The heaviest weight always gets its label; the rest fill in from the left where they fit.
  const last = names.at(-1);
  let edge = -Infinity;
  for (const n of names) {
    const w = reach(n);
    if (n.x < plot.x + 2 || n.x > plot.x + plot.w - 2 || n.x - w < edge + gap) continue;
    if (last && n !== last && last.x < plot.x + plot.w && n.x + w + gap > last.x - reach(last)) continue;
    edge = n.x + w;
    if (hotName && Math.abs(hotName.x - n.x) < w + reach(hotName) + 10) continue;
    ctx.fillText(n.text, n.x, baseline);
  }
  if (hotName) plate(hotName.text, hotName.x, baseline);

  let above = Infinity;
  grid.rows.forEach((reps, row) => {
    const wanted = row < grid.denseRows ? reps % 5 === 0 : row < grid.rows.length - 1;
    const y = yOf(layout, row + 0.5);
    if (!wanted || y < plot.y || y > plot.y + plot.h || above - y < size * 1.05) return;
    above = y;
    if (hot && Math.abs(yOf(layout, hot.row + 0.5) - y) < size * 1.3) return;
    ctx.textAlign = 'right';
    ctx.fillText(String(reps), side, y);
  });
  if (hot) {
    const text = String(grid.rows[hot.row]);
    ctx.textAlign = 'center';
    plate(text, side - ctx.measureText(text).width / 2, yOf(layout, hot.row + 0.5));
  }

  // Unit names sit in the two corners of the margin.
  ctx.font = lettering(theme, big ? 16 : 13.5);
  ctx.textAlign = 'right';
  const firstName = names[0];
  const clearOf = firstName && firstName.x >= plot.x ? firstName.x - reachOfFirst - 4 : Infinity;
  ctx.fillText(options.units, Math.min(plot.x - 4, clearOf), baseline);
  ctx.fillText('reps', plot.x - 1, plot.y - (big ? 11 : 9));
}

/** Guides to both scales. They stop at every count, so none looks crossed out. */
function paintCrosshair(ctx: Ctx, scene: Scene, { cell }: Crosshair, counts: readonly Sounding[]): void {
  const { layout, theme } = scene;
  const { plot, cw, ch } = layout;
  const { x, y } = centreOf(layout, cell);
  ctx.save();
  ctx.strokeStyle = theme.ink;
  ctx.save();
  clipAround(ctx, layout, counts);
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.moveTo(plot.x, y);
  ctx.lineTo(x - cw / 2, y);
  ctx.moveTo(x, plot.y + plot.h);
  ctx.lineTo(x, y + ch / 2);
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x - Math.max(cw, 10) / 2, y - Math.max(ch, 10) / 2, Math.max(cw, 10), Math.max(ch, 10));
  ctx.restore();
}

function paintTag(ctx: Ctx, scene: Scene, { cell }: Crosshair): void {
  const { chart, layout, theme, options } = scene;
  const at = centreOf(layout, cell);
  const text = setText(cornerOfCell(chart.grid, cell), options.units);
  ctx.font = figures(theme, 18, 700);
  const w = ctx.measureText(text).width + 20;
  const x = Math.min(layout.width - w - 2, Math.max(2, at.x - w / 2));
  // Clear of the finger: above it, or beside the top edge when there is no room above.
  const y = Math.max(2, at.y - 66);
  ctx.fillStyle = theme.ink;
  ctx.fillRect(x, y, w, 30);
  ctx.fillStyle = theme.land;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + 16);
}

/** The point of a box nearest to another point. */
const nearest = (b: Box, x: number, y: number) => ({ x: Math.min(b.x + b.w, Math.max(b.x, x)), y: Math.min(b.y + b.h, Math.max(b.y, y)) });

interface Tag extends Box { text: string; /** Where the set it dates is. */ by: Cell }

/** Where the date of the picked cell goes: on the nearest land with room for it, or in the margin above the map. It never covers a count. */
function dateTag(ctx: Ctx, scene: Scene): Tag | null {
  const { chart, engine, frame, layout, theme, options: { selected } } = scene;
  const first = selected && pickBox(scene) && engine.firstReached(chart.lift, selected.kg, selected.reps, frame.t);
  if (!first) return null;
  const by = { col: colOf(chart.grid, first.mark.kg), row: rowOf(chart.grid, first.mark.reps) };
  const to = centreOf(layout, by);
  const { plot, big } = layout;
  ctx.font = lettering(theme, big ? 16 : 14);
  const text = `First ${dateText(first.mark.t)}`;
  const w = ctx.measureText(text).width + 14;
  const h = big ? 24 : 21;
  const right = plot.x + plot.w - w;
  let best: { box: Box; far: number } | null = null;
  for (let x = plot.x; x <= right; x += 4) {
    let mark = plot.y + plot.h;
    frame.edgeHeights.forEach((rows, col) => {
      if (xOf(layout, col) < x + w + 6 && xOf(layout, col + 1) > x - 6) mark = Math.min(mark, yOf(layout, rows));
    });
    const lowest = mark - h - 7;
    if (lowest < plot.y + 1) continue;
    const box = { x, y: Math.min(lowest, Math.max(plot.y + 1, to.y - h / 2)), w, h };
    const near = nearest(box, to.x, to.y);
    const far = Math.hypot(near.x - to.x, near.y - to.y);
    if (!best || far < best.far) best = { box, far };
  }
  const box = best?.box ?? { x: Math.max(plot.x, Math.min(right, to.x - w / 2)), y: 0, w, h: Math.min(h, plot.y - 1) };
  return { ...box, text, by };
}

type Spot = { x: number; y: number };
type Line = readonly [from: Spot, to: Spot];
const SHORTEST_LINE = 6;

/** The parts of a line that no count covers. Specks between two counts are left out. */
export function clearParts([from, to]: Line, counts: readonly Pick<Sounding, 'x' | 'y' | 'w' | 'h'>[]): Line[] {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy);
  const covered = counts.flatMap(({ x, y, w, h }) => {
    let [start, end] = [0, 1];
    for (const [at, step, low, high] of [[from.x, dx, x - w, x + w], [from.y, dy, y - h, y + h]] as const) {
      if (step === 0) {
        if (at <= low || at >= high) return [];
        continue;
      }
      const [a, b] = [(low - at) / step, (high - at) / step];
      start = Math.max(start, Math.min(a, b));
      end = Math.min(end, Math.max(a, b));
    }
    return end > start ? [{ start, end }] : [];
  }).sort((a, b) => a.start - b.start);
  const parts: Line[] = [];
  const point = (share: number) => ({ x: from.x + dx * share, y: from.y + dy * share });
  let clear = 0;
  for (const { start, end } of [...covered, { start: 1, end: 1 }]) {
    if ((start - clear) * length >= SHORTEST_LINE) parts.push([point(clear), point(start)]);
    clear = Math.max(clear, end);
  }
  return parts;
}

/** Where a line from the middle of a box towards a point leaves the box, or null when the point is inside. */
function leave(box: Box, to: Spot): Spot | null {
  const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
  const share = 1 / Math.max(Math.abs(to.x - x) / (box.w / 2), Math.abs(to.y - y) / (box.h / 2));
  return share < 1 ? { x: x + (to.x - x) * share, y: y + (to.y - y) * share } : null;
}

/** The mark around the set that first got there: round where there is room, one row high where rows are close together. */
function firstBox(layout: Layout, cell: Cell): Box & { round: boolean } {
  const { x, y } = centreOf(layout, cell);
  const round = layout.ch >= 16;
  const [w, h] = round ? Array<number>(2).fill(Math.max(8, Math.min(layout.ch, layout.cw) * 0.55) * 2) as [number, number] : [Math.max(layout.cw, 12), layout.ch];
  return { x: x - w / 2, y: y - h / 2, w, h, round };
}

/** From the picked cell to the set that first reached it, and from there to its date. */
function tagLines(scene: Scene, { by, ...tag }: Tag, counts: readonly Sounding[]): Line[] {
  const { chart, layout, options: { selected } } = scene;
  const pick = pickBox(scene)!;
  const cell = cellOfCorner(chart.grid, selected!);
  const exact = by.col === cell.col && by.row === cell.row;
  const set = exact ? pick : firstBox(layout, by);
  const at = centreOf(layout, by);
  const lines: Line[] = [];
  if (!exact) {
    const from = leave(pick, at);
    const to = leave(set, centreOf(layout, cell));
    // Neighbours stand so close that the two outlines touch, and no line is needed.
    if (from && to && (to.x - from.x) * (at.x - from.x) + (to.y - from.y) * (at.y - from.y) > 0) lines.push([from, to]);
  }
  const date = nearest(tag, at.x, at.y);
  const from = leave(set, date);
  if (from) lines.push([from, date]);
  return lines.flatMap(line => clearParts(line, counts));
}

/** Small boxes along a line, for labels to keep clear of. */
export function boxesAlong([from, to]: Line, reach = 5): Box[] {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / reach);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const share = steps ? i / steps : 0;
    return { x: from.x + (to.x - from.x) * share - reach, y: from.y + (to.y - from.y) * share - reach, w: reach * 2, h: reach * 2 };
  });
}

/** The picked cell, a line to the set that first reached it, and that date. A cell never done gets a dashed outline and no line. */
function paintSelection(ctx: Ctx, scene: Scene, selected: Corner, tag: Tag | null, lines: readonly Line[]): void {
  const { chart, frame, layout, theme } = scene;
  const pick = pickBox(scene);
  if (!pick) return;
  const cell = cellOfCorner(chart.grid, selected);
  /** Ink on a pale rim, so the outline is seen on every ground and beside the high-water mark. */
  const outline = (trace: () => void, width: number, dash: number[] = []) => {
    for (const [colour, wide] of [[theme.paper, width * 2 + 0.5], [theme.ink, width]] as const) {
      ctx.beginPath();
      trace();
      ctx.setLineDash(colour === theme.ink ? dash : []);
      ctx.strokeStyle = colour;
      ctx.lineWidth = wide;
      ctx.stroke();
    }
    ctx.setLineDash([]);
  };
  /** On new ground a pale line inside the cell is enough, and hides none of it. */
  const pale = ({ x, y, w, h }: Box) => {
    ctx.strokeStyle = theme.paper;
    ctx.lineWidth = 1.25;
    ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
  };
  const exact = tag?.by.col === cell.col && tag.by.row === cell.row;
  ctx.save();
  for (const [from, to] of lines) outline(() => { ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); }, 2);
  if (tag && !exact) {
    const { round, ...box } = firstBox(layout, tag.by);
    if (isNew(frame, tag.by)) pale(box);
    else if (round) outline(() => ctx.arc(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, 0, Math.PI * 2), 2.25);
    else outline(() => ctx.rect(box.x, box.y, box.w, box.h), 1.25);
  }
  clipToPlot(ctx, layout, 2.5);
  // The set that took new ground is the strongest thing on the map, and its date points at it.
  if (!isNew(frame, cell)) outline(() => ctx.rect(pick.x, pick.y, pick.w, pick.h), 2.25, tag ? [] : [4, 3]);
  else if (!exact) pale(pick);
  ctx.restore();
  if (!tag) return;
  ctx.font = lettering(theme, layout.big ? 16 : 14);
  ctx.fillStyle = theme.ink;
  ctx.fillRect(tag.x, tag.y, tag.w, tag.h);
  ctx.fillStyle = theme.land;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag.text, tag.x + tag.w / 2, tag.y + tag.h / 2 + 1);
}

/** A small map cannot be zoomed, so nothing on it leaves the plot and nothing needs a clip. */
function paintSmall(ctx: Ctx, scene: Scene): void {
  const { layout: { plot, width, height } } = scene;
  if (scene.insideOnly) ctx.fillRect(plot.x, plot.y, plot.w, plot.h);
  else ctx.fillRect(0, 0, width + 2, height + 2);
  paintGround(ctx, scene, []);
  paintHighWater(ctx, scene);
  if (scene.insideOnly) paintNeatline(ctx, scene);
  else {
    paintBorder(ctx, scene);
    paintAxisLabels(ctx, scene);
  }
}

export function paint(ctx: Ctx, scene: Scene): void {
  const { layout, options, theme, ratio, crosshair } = scene;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = theme.land;
  if (layout.compact) {
    paintSmall(ctx, scene);
    return;
  }
  const tag = dateTag(ctx, scene);
  const counts = soundings(scene);
  const lines = tag ? tagLines(scene, tag, counts) : [];
  const taken = [tag, pickBox(scene), ...lines.flatMap(line => boxesAlong(line))].filter(box => box !== null);
  const dates = cornerDates(ctx, scene, taken, tag?.by);
  // A little over, because a canvas of fractional height has one more row of pixels than its rounded size.
  ctx.fillRect(0, 0, layout.width + 2, layout.height + 2);
  ctx.save();
  clipToPlot(ctx, layout);
  paintGround(ctx, scene, counts);
  const lineBoxes = options.showTidelines ? paintTidelines(ctx, scene, counts, taken) : [];
  ctx.restore();
  ctx.save();
  clipToPlot(ctx, layout, 1);
  paintHighWater(ctx, scene);
  paintCounts(ctx, scene, counts);
  // The ring of the latest day goes a little past its dot, and the line under a figure past the figure.
  const countBoxes = counts.map(({ x, y, w, h, latest }) => { const room = latest ? 4 : 2; return { x: x - w - room, y: y - h - room, w: (w + room) * 2, h: (h + room) * 2 }; });
  paintGroundNames(ctx, scene, [...taken, ...dates], [...taken, ...dates, ...lineBoxes, ...countBoxes]);
  ctx.restore();
  paintDates(ctx, scene, dates);
  paintBorder(ctx, scene);
  paintAxisLabels(ctx, scene);
  if (options.selected) paintSelection(ctx, scene, options.selected, tag, lines);
  if (crosshair) {
    ctx.save();
    clipToPlot(ctx, layout);
    paintCrosshair(ctx, scene, crosshair, counts);
    ctx.restore();
    if (crosshair.touch) paintTag(ctx, scene, crosshair);
  }
}
