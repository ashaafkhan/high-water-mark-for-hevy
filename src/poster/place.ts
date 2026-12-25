// Where the names go on a lift's chart: each year end on its own dashed line, by the rule of the live map, and
// "never done" on the open ground.
import { endsOf } from '../map/frame';
import type { Box } from './draw';
import type { Tideline } from './facts';

/** Where the chart stands on the sheet, and how large one weight and one rep are. */
export interface Grid { map: Box; base: number; row: number; column: number }

/** `x` and `y` are the middle of the words. `under` is the ground they stand on. */
export interface LineName { text: string; x: number; y: number; upright: boolean; box: Box; under: { column: number; reps: number } }
/** `label` is the date in full, also where the name on the chart had to be short. */
export interface NamedLine { heights: number[]; label: string; name: LineName }

/** What the names have to respect. `mark` is the thick line, `avoid` what is already written. */
export interface Ground { grid: Grid; mark: number[]; avoid: Box[]; size: number; thick: number; measure: (text: string) => number }

const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const touches = (boxes: readonly Box[], box: Box) => boxes.some(b => overlap(b, box));

const yOf = ({ base, row }: Grid, reps: number) => base - reps * row;
const xOf = ({ map, column }: Grid, boundary: number) => map.x + boundary * column;

/** One thin box for each straight part of the thick line. */
export function boxesOfLine(grid: Grid, heights: readonly number[], thick: number): Box[] {
  const half = thick / 2;
  return heights.flatMap((h, i) => {
    const [y, next] = [yOf(grid, h), yOf(grid, heights[i + 1] ?? 0)];
    return [
      { x: xOf(grid, i) - half, y: y - half, w: grid.column + thick, h: thick },
      { x: xOf(grid, i + 1) - half, y: y - half, w: thick, h: next - y + thick },
    ];
  });
}

/** A stretch where a line goes straight down, after the column `column`. */
interface Drop { column: number; top: number; bottom: number }
const dropsOf = (grid: Grid, heights: readonly number[]): Drop[] => heights.flatMap((h, column) => {
  const next = heights[column + 1] ?? 0;
  return h > next ? [{ column, top: yOf(grid, h), bottom: yOf(grid, next) }] : [];
});

/** The parts of the drops that every one of these lines runs down together. */
const sharedDrops = (grid: Grid, lines: readonly number[][]): Drop[] => lines.map(heights => dropsOf(grid, heights)).reduce((all, drops) => all.flatMap(a => drops
  .filter(b => a.column === b.column)
  .map(b => ({ column: a.column, top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) }))
  .filter(shared => shared.bottom > shared.top)));

/** Up a drop, from the lightest reps. Where part of it is the thick line too, only above that part. Never on the edge of the sheet. */
function upright(ground: Ground, drops: readonly Drop[], text: string, placed: readonly LineName[]): LineName | null {
  const { grid, mark, size } = ground;
  const length = ground.measure(text) + size * 0.8;
  for (const { column, top, bottom } of [...drops].reverse()) {
    if (column === mark.length - 1) continue;
    const x = xOf(grid, column + 1);
    const [markTop, markBottom] = [yOf(grid, mark[column]!), yOf(grid, mark[column + 1]!)];
    const shared = markTop < bottom && markBottom > top && markBottom > markTop;
    const low = shared ? markTop - size * 0.4 : bottom;
    const box = { x: x - size * 0.6, y: low - length, w: size * 1.2, h: length };
    if (box.y < Math.max(top, grid.map.y) || !isFree(ground, box, placed)) continue;
    const y = low - length / 2;
    return { text, x, y, upright: true, box, under: { column, reps: Math.floor((grid.base - y) / grid.row) } };
  }
  return null;
}

/** Along a level stretch below the thick line, centred on a column or on the line between two, the heaviest first. */
function level(ground: Ground, heights: readonly number[], text: string, placed: readonly LineName[]): LineName | null {
  const { grid, mark, size } = ground;
  const length = ground.measure(text) + size * 0.8;
  for (let half = heights.length * 2 - 1; half >= 1; half--) {
    const x = xOf(grid, half / 2);
    const [from, to] = [x - length / 2, x + length / 2].map(at => Math.floor((at - grid.map.x) / grid.column)) as [number, number];
    const reps = heights[from];
    if (!reps || to >= heights.length) continue;
    const under = heights.slice(from, to + 1).every(h => h === reps) && mark.slice(from, to + 1).every(h => h > reps);
    const y = yOf(grid, reps);
    const box = { x: x - length / 2, y: y - size * 0.55, w: length, h: size * 1.1 };
    if (!under || box.y < grid.map.y || !isFree(ground, box, placed)) continue;
    return { text, x, y, upright: false, box, under: { column: from, reps } };
  }
  return null;
}

const isFree = ({ grid, mark, avoid, thick }: Ground, box: Box, placed: readonly LineName[]) =>
  !touches([...avoid, ...boxesOfLine(grid, mark, thick), ...placed.map(name => name.box)], box);

/** In full, or as the date alone where that is all there is room for. */
function ways(lines: readonly Tideline[]): string[] {
  const years = lines.flatMap(line => line.years);
  const full = years.length > 0 ? endsOf(years) : lines[0]!.label;
  return [full, full.replace(/^Ends? of /, '')];
}
const first = <T>(texts: string[], place: (text: string) => T | null) => texts.reduce<T | null>((found, text) => found ?? place(text), null);

/**
 * Names each line where it runs alone. One that has only a drop in common with a line already named shares its name.
 * A line without an honest place for a name is left out, because a line nobody can date says nothing.
 */
export function nameLines(lines: readonly Tideline[], ground: Ground): NamedLine[] {
  const groups: { lines: Tideline[]; name: LineName }[] = [];
  for (const line of lines) {
    const placed = groups.map(g => g.name);
    const own = first(ways([line]), text => upright(ground, dropsOf(ground.grid, line.heights), text, placed) ?? level(ground, line.heights, text, placed));
    if (own) {
      groups.push({ lines: [line], name: own });
      continue;
    }
    for (const group of groups) {
      const together = [...group.lines, line];
      const others = placed.filter(name => name !== group.name);
      const name = together.every(l => l.years.length > 0)
        ? first(ways(together), text => upright(ground, sharedDrops(ground.grid, together.map(l => l.heights)), text, others)) : null;
      if (!name) continue;
      Object.assign(group, { lines: together, name });
      break;
    }
  }
  return groups.flatMap(g => g.lines.map(line => ({ heights: line.heights, label: line.label, name: g.name })));
}

/** The middle of the largest corner of open ground that holds these words, below `top` and clear of everything else. */
export function openGround({ grid, mark, avoid, size, measure }: Ground, text: string, top: number): { x: number; y: number } | null {
  const [w, h] = [measure(text), size];
  const right = grid.map.x + grid.map.w;
  const corners = mark.map((reps, column) => {
    const x = xOf(grid, column);
    return { x, y: top, w: right - x, h: yOf(grid, reps) - top };
  }).filter(c => c.w >= w + size * 2 && c.h >= h * 2.2).sort((a, b) => b.w * b.h - a.w * a.h);
  for (const corner of corners) {
    for (const [across, down] of [[0.5, 0.5], [0.5, 0.35], [0.5, 0.65], [0.65, 0.5], [0.35, 0.5], [0.7, 0.3], [0.7, 0.7]] as const) {
      const [x, y] = [corner.x + corner.w * across, corner.y + corner.h * down];
      const box = { x: x - w / 2 - size * 0.5, y: y - h * 0.8, w: w + size, h: h * 1.6 };
      const inside = box.x >= corner.x && box.x + box.w <= right && box.y >= corner.y && box.y + box.h <= corner.y + corner.h;
      if (inside && !touches(avoid, box)) return { x, y };
    }
  }
  return null;
}
