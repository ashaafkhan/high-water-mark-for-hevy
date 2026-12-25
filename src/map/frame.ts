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

/** Where the mark stood when one or more years ended. */
export interface Tideline { label: string; years: number[]; t: number; heights: number[] }

/** "End of 2025", "Ends of 2024 and 2025", "Ends of 2022 to 2025". Never a dash, which would read as one long year. */
export function endsOf(years: readonly number[]): string {
  const [first, last] = [years[0]!, years.at(-1)!];
  if (years.length === 1) return `End of ${first}`;
  if (years.length > 2 && last - first === years.length - 1) return `Ends of ${first} to ${last}`;
  return `Ends of ${years.slice(0, -1).join(', ')} and ${last}`;
}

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
      yearEnds.push({ label: endsOf([year]), years: [year], t, heights: heights(grid, engine.edgeAt(lift, t)) });
    }
  }
  return { lift, grid, col: lift.marks.map(m => colOf(grid, m.kg)), row: lift.marks.map(m => rowOf(grid, m.reps)), dayStart, daysBefore, yearEnds };
}

const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i]);

/** The first year with a line of its own when older ones are left out, or else null. */
export function linesSince(chart: Chart, frame: Frame): number | null {
  const all = yearLines(chart, frame);
  return all.length > MOST_LINES ? all.at(-MOST_LINES)!.years[0]! : null;
}

const MOST_LINES = 3;
export const tidelines = (chart: Chart, frame: Frame): Tideline[] => yearLines(chart, frame).slice(-MOST_LINES);

/** Year-end lines that had passed by the frame's time and still differ from today's edge. Equal years share one line. */
function yearLines(chart: Chart, frame: Frame): Tideline[] {
  const lines: Tideline[] = [];
  for (const line of chart.yearEnds) {
    if (line.t >= frame.t || same(line.heights, frame.edgeHeights)) continue;
    const previous = lines.at(-1);
    if (previous && same(previous.heights, line.heights)) {
      const years = [...previous.years, ...line.years];
      lines[lines.length - 1] = { ...line, years, label: endsOf(years) };
    } else lines.push(line);
  }
  return lines;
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
