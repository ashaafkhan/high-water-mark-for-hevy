// Everything a map shows at one moment, taken from the engine. Painting a frame needs no other source of truth.
import { tideWindow } from '../insights';
import type { Corner, Engine, Lift } from '../types';
import { buildGrid, colOf, heights, rowOf, type Grid } from './geometry';

const DAY_MS = 86_400_000;
const RETIRED_DAYS = 60;
/** New ground is only claimed once a lift was trained on this many earlier days. */
const CHARTING_DAYS = 3;

/** Lookups that depend only on the lift, so replay frames stay cheap. */
export interface Chart {
  lift: Lift; grid: Grid;
  /** Column and row of each mark, in the order of lift.marks. */
  col: number[]; row: number[];
  /** Local midnight before each mark, and how many training days came before that day. */
  dayStart: number[]; daysBefore: number[];
  yearEnds: Tideline[];
}

export interface Tideline { label: string; t: number; heights: number[] }

export interface Frame {
  t: number; windowDays: number;
  edge: Corner[]; tide: Corner[];
  /** Rows covered per column. */
  edgeHeights: number[]; tideHeights: number[];
  /** Marks before `seen` are on the map; those from `tideFrom` are in the tide; those from `latestFrom` are the latest day's. */
  seen: number; tideFrom: number; latestFrom: number;
  /** The edge as it stood before the latest day, when that day is in the tide and moved the edge. */
  before: number[] | null;
  retired: boolean;
}

export function countUntil(items: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function buildChart(lift: Lift, engine: Engine): Chart {
  const grid = buildGrid(lift);
  const dayStart: number[] = [];
  const daysBefore: number[] = [];
  lift.marks.forEach((m, i) => {
    const start = new Date(m.t).setHours(0, 0, 0, 0);
    daysBefore.push(i === 0 ? 0 : daysBefore[i - 1]! + (start === dayStart[i - 1] ? 0 : 1));
    dayStart.push(start);
  });
  const yearEnds: Tideline[] = [];
  if (lift.marks.length > 0) {
    const last = new Date(lift.lastT).getFullYear();
    for (let year = new Date(lift.firstT).getFullYear(); year <= last; year++) {
      const t = new Date(year + 1, 0, 1).getTime() - 1;
      yearEnds.push({ label: String(year), t, heights: heights(grid, engine.edgeAt(lift, t)) });
    }
  }
  return { lift, grid, col: lift.marks.map(m => colOf(grid, m.kg)), row: lift.marks.map(m => rowOf(grid, m.reps)), dayStart, daysBefore, yearEnds };
}

const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i]);

/** Year-end lines that had passed by the frame's time and still differ from today's edge. Equal years share one line. At most three. */
export function tidelines(chart: Chart, frame: Frame): Tideline[] {
  const lines: Tideline[] = [];
  for (const line of chart.yearEnds) {
    if (line.t >= frame.t || same(line.heights, frame.edgeHeights)) continue;
    const previous = lines.at(-1);
    if (previous && same(previous.heights, line.heights)) lines[lines.length - 1] = { ...line, label: `${previous.label.slice(0, 4)}–${line.label}` };
    else lines.push(line);
  }
  return lines.slice(-3).map(line => ({ ...line, label: `End of ${line.label}` }));
}

/** `mayBeRetired` is the app's verdict on the lift; the map still only mutes it 60 days after the last set done by `t`. */
export function frameAt(chart: Chart, engine: Engine, t: number, mayBeRetired = false): Frame {
  const { lift, grid } = chart;
  const windowDays = tideWindow(lift, t);
  const edge = engine.edgeAt(lift, t);
  const tide = engine.tideAt(lift, t, windowDays);
  const seen = countUntil(lift.marks, t);
  const tideFrom = Math.min(seen, countUntil(lift.marks, t - windowDays * DAY_MS));
  const edgeHeights = heights(grid, edge);
  let latestFrom = seen;
  let before: number[] | null = null;
  if (seen > tideFrom) {
    const start = chart.dayStart[seen - 1]!;
    while (latestFrom > 0 && chart.dayStart[latestFrom - 1] === start) latestFrom--;
    if (chart.daysBefore[latestFrom]! >= CHARTING_DAYS) {
      const h = heights(grid, engine.edgeAt(lift, start - 1));
      if (!same(h, edgeHeights)) before = h;
    }
  }
  return {
    t, windowDays, edge, tide, edgeHeights, tideHeights: heights(grid, tide),
    seen, tideFrom, latestFrom, before,
    retired: mayBeRetired && seen > 0 && t - lift.marks[seen - 1]!.t >= RETIRED_DAYS * DAY_MS,
  };
}

/** The same for small maps, which show no counts and no tidelines: most sessions change nothing on them. */
export const compactKey = (f: Frame) => `${f.edgeHeights}/${f.tideHeights}/${f.before}/${f.retired}`;
/** Two frames with the same key look the same, so replay can skip painting. */
export const frameKey = (f: Frame) => `${f.seen}/${f.tideFrom}/${f.latestFrom}/${f.retired}/${new Date(f.t).getFullYear()}`;
