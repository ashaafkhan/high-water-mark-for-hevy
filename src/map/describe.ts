// Words that say what a map shows. Plain text: set it with textContent, or escape it.
import type { Corner, Engine, Lift, Units } from '../types';
import { dateText, plural, setText, weight, weightNumber } from './format';
import { buildChart, frameAt, linesSince, tidelines, type Chart, type Frame } from './frame';

export interface DescribeOptions {
  t: number; units: Units; retired?: boolean;
  /** How the map draws its counts at this size: canvas.dataset.counts. Without it the key explains both ways. */
  counts?: 'numbers' | 'dots';
}

const charts = new WeakMap<Lift, Chart>();
function chartOf(lift: Lift, engine: Engine): Chart {
  const chart = charts.get(lift) ?? buildChart(lift, engine);
  charts.set(lift, chart);
  return chart;
}

const list = (items: string[]) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** "20 reps up to 45 kg, 15 up to 65 kg and 6 up to 70 kg" */
function edgeText(edge: Corner[], units: Units): string {
  return list(edge.map(({ kg, reps }, i) => `${i === 0 ? plural(reps, 'rep') : reps} up to ${weight(kg, units)}`));
}

/** The date of the latest day, and its sets while they are marked on the map. */
function lastDone(lift: Lift, frame: Frame, units: Units): string {
  const last = lift.marks[frame.seen - 1];
  if (!last) return '';
  const sets = [...new Set(lift.marks.slice(frame.latestFrom, frame.seen).map(m => setText(m, units)))];
  return `Last done${lift.bare.length > 0 ? ' with weight' : ''} ${dateText(last.t)}${sets.length > 0 ? `, with ${list(sets)}` : ''}.`;
}

/** Text equivalent of a map at one moment, in one paragraph. */
export function describeMap(lift: Lift, engine: Engine, { t, units, retired = false }: DescribeOptions): string {
  const chart = chartOf(lift, engine);
  const frame = frameAt(chart, engine, t, retired);
  const when = dateText(t);
  if (frame.seen === 0) return `${lift.title}. Map of weight against reps on ${when}. No sets by then.`;
  const { cols } = chart.grid;
  const lightest = weight(cols[0]!, units);
  const parts = [
    `${lift.title}. Map of weight against reps on ${when}.`,
    `${plural(frame.seen, 'set')} logged by then.`,
    cols.length === 1 ? `One weight has a column: ${lightest}.` : `${cols.length} weights have a column, from ${lightest} to ${weight(cols.at(-1)!, units)}.`,
    `High-water mark: ${edgeText(frame.edge, units)}.`,
  ];
  if (frame.retired) parts.push(`Retired. ${lastDone(lift, frame, units)}`);
  else if (frame.tide.length === 0) parts.push(`No sets${lift.bare.length > 0 ? ' with weight' : ''} in the ${frame.windowDays} days before, so there is no current tide. ${lastDone(lift, frame, units)}`);
  else {
    parts.push(`Current tide, from the last ${frame.windowDays} days: ${edgeText(frame.tide, units)}. ${lastDone(lift, frame, units)}`);
    if (frame.before) {
      const taken = frame.edge.filter(c => {
        const col = cols.indexOf(c.kg);
        return frame.edgeHeights[col]! > frame.before![col]!;
      });
      parts.push(`New ground that day: ${list(taken.map(c => setText(c, units)))}.`);
    }
  }
  return parts.join(' ').trim();
}

/** What is known about one weight and rep count. For a live region or a caption after a pick. */
export function describeCell(lift: Lift, engine: Engine, cell: Corner, { t, units }: DescribeOptions): string {
  const chart = chartOf(lift, engine);
  const name = setText(cell, units);
  const first = engine.firstReached(lift, cell.kg, cell.reps, t);
  if (!first) return `${name}. Never done by ${dateText(t)}.`;
  const frame = frameAt(chart, engine, t);
  const col = chart.grid.cols.indexOf(cell.kg);
  const row = chart.grid.rows.indexOf(cell.reps);
  let here = 0;
  for (let i = 0; i < frame.seen; i++) if (chart.col[i] === col && chart.row[i] === row) here++;
  const exact = first.mark.reps === cell.reps && chart.col[lift.marks.indexOf(first.mark)] === col;
  const reached = `First reached ${dateText(first.mark.t)}${exact ? '' : ` by ${setText(first.mark, units)}`}.`;
  const count = here === 0 ? 'No set at exactly this weight and rep count.' : `${plural(here, 'set')} at exactly this weight and rep count.`;
  const now = engine.isReached(frame.tide, cell.kg, cell.reps) ? 'In the current tide.' : 'Not in the current tide.';
  return `${name}. ${reached} ${count} ${now}`;
}

export interface LegendItem {
  /** CSS variable that holds the swatch colour, or null for a note without one. */
  colour: string | null;
  /** `text` is a count of the latest day. `number` and `dots` are counts in general. */
  kind: 'fill' | 'line' | 'dashes' | 'text' | 'number' | 'dots' | 'note';
  text: string;
}

/** What is on the map at this moment, for a key that the page writes. */
export interface Shown { water: boolean; shore: boolean; retired: boolean; ground: boolean; /** Labels of the dashed lines. */ lines: string[]; /** The first year drawn, when older lines are left out. */ since: number | null }
export function shownOn(lift: Lift, engine: Engine, { t, retired = false }: Pick<DescribeOptions, 't' | 'retired'>): Shown {
  const chart = chartOf(lift, engine);
  const frame = frameAt(chart, engine, t, retired);
  const past = frame.edgeHeights.some((h, i) => h > frame.tideHeights[i]!);
  return {
    water: frame.tide.length > 0, shore: past && !frame.retired, retired: past && frame.retired, ground: frame.before !== null,
    lines: tidelines(chart, frame).map(line => line.label), since: linesSince(chart, frame),
  };
}

/** Explains only what the map shows at this moment. */
export function legend(lift: Lift, engine: Engine, { t, units, retired = false, counts }: DescribeOptions): LegendItem[] {
  const chart = chartOf(lift, engine);
  const frame = frameAt(chart, engine, t, retired);
  const items: LegendItem[] = [];
  const wet = frame.tide.length > 0;
  if (wet) items.push({ colour: '--map-water', kind: 'fill', text: `Matched or beaten in the last ${frame.windowDays} days` });
  if (frame.edgeHeights.some((h, i) => h > frame.tideHeights[i]!)) {
    items.push(frame.retired
      ? { colour: '--map-retired', kind: 'fill', text: 'Reached before this lift was retired' }
      : { colour: '--map-shore', kind: 'fill', text: 'Reached before, not lately' });
  }
  items.push({ colour: '--map-land', kind: 'fill', text: 'Never done' });
  if (frame.seen > 0) items.push({ colour: '--map-ink', kind: 'line', text: 'High-water mark: the most reps ever done at each weight or heavier' });
  const ends = tidelines(chart, frame);
  if (ends.length > 0) items.push({ colour: '--map-ink', kind: 'dashes', text: `Where the high-water mark stood: ${list(ends.map(end => end.label.toLowerCase()))}` });
  const latest = frame.seen > 0 ? dateText(lift.marks[frame.seen - 1]!.t) : '';
  if (frame.before) items.push({ colour: '--map-accent', kind: 'fill', text: `New ground on ${latest}, the last time this lift was done` });
  if (frame.seen > 0) {
    items.push(counts === 'numbers' ? { colour: '--map-ink', kind: 'number', text: 'Sets logged there' }
      : counts === 'dots' ? { colour: '--map-ink', kind: 'dots', text: 'Sets logged there, larger for more' }
      : { colour: null, kind: 'note', text: 'A number is how many sets were logged there. Where columns are narrow it is a dot, larger for more sets.' });
  }
  if (wet) {
    items.push({ colour: '--map-ink', kind: 'text', text: counts === 'numbers' ? `Underlined: logged on ${latest}, the latest day`
      : counts === 'dots' ? `Ringed: logged on ${latest}, the latest day`
      : `Logged on the latest day, ${latest}. A dot has a ring instead of the line.` });
  }
  if (wet) items.push({ colour: null, kind: 'note', text: 'The darker blue along the shore is shading, not a measurement.' });
  if (chart.grid.cols.length > 1) items.push({ colour: null, kind: 'note', text: `Weight columns are evenly spaced. The steps in ${units} between them are not always equal.` });
  if (chart.grid.denseRows < chart.grid.rows.length) items.push({ colour: null, kind: 'note', text: `Above ${chart.grid.denseRows} reps, only rep counts that were done have a row.` });
  return items;
}

export { weightNumber };
