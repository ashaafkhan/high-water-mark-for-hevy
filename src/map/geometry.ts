// Pure geometry of a map: which weights and rep counts get a column or a row, where they land, and what lies under a point.
import type { Corner, Lift } from '../types';

const KG_TOLERANCE = 0.05;
/** Every rep count gets a row up to here. Past it, only rep counts actually done do. */
const FULL_ROWS = 30;
const MIN_ROWS = 12;
/** A cell this size is comfortable to touch, so zoom always goes at least this far. */
export const TOUCH_CELL = 44;

export interface Grid {
  /** Weight of each column, ascending and evenly spaced on the map. */
  cols: number[];
  /** Rep count of each row, from the bottom. Row 0 is 1 rep. */
  rows: number[];
  /** Rows below this index are consecutive rep counts; rows from it on skip counts never done. */
  denseRows: number;
}

export interface Box { x: number; y: number; w: number; h: number }
export interface Viewport { zoom: number; panX: number; panY: number }
export const HOME: Viewport = { zoom: 1, panX: 0, panY: 0 };

export interface Layout {
  width: number; height: number;
  plot: Box;
  /** Size of one cell at the current zoom. */
  cw: number; ch: number;
  view: Viewport; maxZoom: number;
  compact: boolean; big: boolean;
}

/** Columns or rows, by index. */
export interface Cell { col: number; row: number }

export function buildGrid(lift: Lift): Grid {
  const used = [...new Set(lift.marks.map(m => Math.floor(m.reps)))].sort((a, b) => a - b);
  const most = used.at(-1) ?? 0;
  const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  // One row past the best rep count, so the high-water mark always has never-done land above it.
  if (most < FULL_ROWS) {
    const rows = upTo(Math.max(MIN_ROWS, most + 1));
    return { cols: lift.weights, rows, denseRows: rows.length };
  }
  const sorted = lift.marks.map(m => m.reps).sort((a, b) => a - b);
  const typical = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  const dense = Math.min(FULL_ROWS, Math.max(15, Math.ceil(typical / 5) * 5));
  return { cols: lift.weights, rows: [...upTo(dense), ...used.filter(r => r > dense), most + 1], denseRows: dense };
}

export function colOf(grid: Grid, kg: number): number {
  return Math.max(0, grid.cols.findLastIndex(w => w <= kg));
}

/** The row a set of this many reps is logged in, which is also the highest row it reaches. */
export const rowOf = (grid: Grid, reps: number) => Math.max(0, grid.rows.findLastIndex(r => r <= reps));

/** Rows covered in each column by a staircase edge. */
export function heights(grid: Grid, edge: readonly Corner[]): number[] {
  return grid.cols.map(kg => {
    const corner = edge.find(c => c.kg + KG_TOLERANCE >= kg);
    return corner ? rowOf(grid, corner.reps) + 1 : 0;
  });
}

export const cornerOfCell = (grid: Grid, { col, row }: Cell): Corner => ({ kg: grid.cols[col]!, reps: grid.rows[row]! });
/** Reps between two rows belong to the upper one: reaching it is what they ask for. */
export function cellOfCorner(grid: Grid, { kg, reps }: Corner): Cell {
  const row = grid.rows.findIndex(r => r >= reps);
  return { col: colOf(grid, kg), row: row < 0 ? grid.rows.length - 1 : row };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function makeLayout(width: number, height: number, grid: Grid, compact: boolean, view: Viewport = HOME): Layout {
  const big = width > 620;
  const [left, top, right, bottom] = compact ? [17, 3, 1, 18] : big ? [46, 24, 12, 34] : [32, 20, 8, 27];
  const plot = { x: left, y: top, w: Math.max(1, width - left - right), h: Math.max(1, height - top - bottom) };
  // Land continues past the heaviest weight. A lift with few weights keeps narrow columns and more open land.
  const cw = plot.w / Math.max(grid.cols.length + 0.6, 3);
  const ch = plot.h / grid.rows.length;
  const maxZoom = compact ? 1 : clamp(TOUCH_CELL / Math.min(cw, ch), 1, 12);
  const zoom = clamp(view.zoom, 1, maxZoom);
  return {
    width, height, plot, big, compact, maxZoom, cw: cw * zoom, ch: ch * zoom,
    view: { zoom, panX: clamp(view.panX, 0, plot.w * (zoom - 1)), panY: clamp(view.panY, 0, plot.h * (zoom - 1)) },
  };
}

/** Left edge of a column. panX counts from the lightest weight, panY from 1 rep. */
export const xOf = (l: Layout, col: number) => l.plot.x - l.view.panX + col * l.cw;
/** Bottom edge of a row, so yOf(rows covered) is the top of the covered part. */
export const yOf = (l: Layout, row: number) => l.plot.y + l.plot.h + l.view.panY - row * l.ch;
export const centreOf = (l: Layout, c: Cell) => ({ x: xOf(l, c.col + 0.5), y: yOf(l, c.row + 0.5) });

/**
 * Cell under a point in canvas CSS pixels. Up to `slop` pixels outside the plot still counts as the nearest cell.
 * The open land past the heaviest weight answers for that weight, so no tap on the map goes unanswered.
 */
export function hitTest(l: Layout, grid: Grid, x: number, y: number, slop = 0): Cell | null {
  const { plot } = l;
  if (x < plot.x - slop || x > plot.x + plot.w + slop || y < plot.y - slop || y > plot.y + plot.h + slop) return null;
  const col = Math.floor((clamp(x, plot.x, plot.x + plot.w) - xOf(l, 0)) / l.cw);
  const row = Math.floor((yOf(l, 0) - clamp(y, plot.y, plot.y + plot.h)) / l.ch);
  if (grid.cols.length === 0) return null;
  return { col: clamp(col, 0, grid.cols.length - 1), row: clamp(row, 0, grid.rows.length - 1) };
}

/** Zooms by `factor` and keeps the point under the pointer where it is. */
export function zoomAt(l: Layout, factor: number, x: number, y: number): Viewport {
  const zoom = clamp(l.view.zoom * factor, 1, l.maxZoom);
  const k = zoom / l.view.zoom;
  const fromLeft = clamp(x - l.plot.x, 0, l.plot.w);
  const fromBottom = clamp(l.plot.y + l.plot.h - y, 0, l.plot.h);
  return { zoom, panX: (l.view.panX + fromLeft) * k - fromLeft, panY: (l.view.panY + fromBottom) * k - fromBottom };
}

/** Moves the view just enough to show a whole cell. */
export function reveal(l: Layout, { col, row }: Cell): Viewport {
  const { plot, view, cw, ch } = l;
  return {
    zoom: view.zoom,
    panX: clamp(view.panX, (col + 1) * cw - plot.w, col * cw),
    panY: clamp(view.panY, (row + 1) * ch - plot.h, row * ch),
  };
}

export type Point = readonly [x: number, y: number];

/** Corners of the staircase, from the left side of the map down to the baseline. Empty when nothing is covered. */
export function stairPoints(l: Layout, h: readonly number[]): Point[] {
  if (!h[0]) return [];
  const points: Point[] = [[xOf(l, 0), yOf(l, h[0])]];
  for (let i = 0; i < h.length; i++) {
    const here = h[i]!;
    const next = h[i + 1] ?? 0;
    if (next === here) continue;
    const x = xOf(l, i + 1);
    points.push([x, yOf(l, here)], [x, yOf(l, next)]);
    if (next === 0) break;
  }
  return points;
}

/** The same staircase pulled back from its shore by `by` pixels, still standing on the left side and the baseline. */
export function insetStair(points: readonly Point[], by: number): readonly Point[] {
  const [left, base] = [points[0]?.[0] ?? 0, points.at(-1)?.[1] ?? 0];
  return by === 0 ? points : points.map(([x, y], i) => [i === 0 ? x : Math.max(left, x - by), Math.min(base, y + by)] as const);
}

/** Corner radius that never reaches the centre of a cell, so rounding cannot change what a cell says. */
export const cornerRadius = (l: Layout) => Math.min(l.cw, l.ch * 2) * 0.42;

/** True when cells have room for figures; otherwise counts are dots. */
export const showsFigures = (l: Layout) => l.cw >= 13 && l.ch >= 11;
