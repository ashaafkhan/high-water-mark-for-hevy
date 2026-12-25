// What ends up on the canvas, read from the calls made to it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { engine } from '../engine';
import type { Corner, Lift, Workout } from '../types';
import { legend } from './describe';
import { dateText } from './format';
import { buildChart, endsOf, frameAt, tidelines } from './frame';
import { cellOfCorner, centreOf, makeLayout, stairPoints, xOf, yOf } from './geometry';
import { boxesAlong, clearParts, paint, type WordSpots } from './paint';
import type { Theme } from './theme';

const coast = engine.buildCoast(JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[]);
const lift = (title: string) => coast.lifts.find(l => l.title === title)!;
const rope = lift('Triceps Rope Pushdown');
const pulldown = lift('Lat Pulldown (Cable)');

/** Every colour is its own name, so a call says what it is for. */
const theme = Object.fromEntries(['land', 'shore', 'water', 'deep', 'coast', 'ink', 'paper', 'grid', 'count', 'count-wet', 'accent', 'retired', 'retired-ink', 'figures', 'lettering']
  .map(name => [name, name])) as unknown as Theme;
theme.waters = ['water'];

interface Call { op: string; args: unknown[]; fill: string; stroke: string; width: number; path: [number, number][] }

function draw(subject: Lift, t: number, selected: Corner | null, width = 390, height = 460, retired = false, words?: WordSpots) {
  const calls: Call[] = [];
  const state: Record<string, unknown> = { fillStyle: '', strokeStyle: '', lineWidth: 1 };
  let path: [number, number][] = [];
  const ctx = new Proxy(state, {
    get: (_, op: string) => (op in state && !['font'].includes(op) ? state[op] : (...args: unknown[]) => {
      if (op === 'measureText') return { width: String(args[0]).length * 5.5 };
      if (op === 'beginPath') path = [];
      if (op === 'moveTo' || op === 'lineTo') path.push(args as [number, number]);
      calls.push({ op, args, fill: String(state.fillStyle), stroke: String(state.strokeStyle), width: Number(state.lineWidth), path: [...path] });
      return undefined;
    }),
    set: (_, key: string, value) => { state[key] = value; return true; },
  });
  const chart = buildChart(subject, engine);
  const frame = frameAt(chart, engine, t, retired);
  const layout = makeLayout(width, height, chart.grid, false);
  const options = { units: 'kg' as const, t, showMarks: true, showTidelines: true, selected, compact: false, reducedMotion: true };
  paint(ctx as unknown as CanvasRenderingContext2D, { chart, frame, layout, options, engine, theme, crosshair: null, ratio: 1, words });
  return { calls, layout, chart, frame };
}

const newDay = rope.events.at(-1)!;

describe('new ground', () => {
  it('is filled with the accent, with pale counts and no outline over the set that took it', () => {
    const { calls, frame, layout, chart } = draw(rope, newDay.t, newDay.corner);
    expect(frame.before).not.toBeNull();
    const fill = calls.findIndex(c => c.op === 'fill' && c.fill === 'accent');
    const edge = calls.findLastIndex(c => c.op === 'stroke' && c.stroke === 'accent');
    expect(fill).toBeGreaterThan(-1);
    expect(edge).toBeGreaterThan(fill);
    const { x } = centreOf(layout, cellOfCorner(chart.grid, newDay.corner));
    const counts = calls.filter(c => c.op === 'fillText' && c.args[1] === x && c.fill === 'paper');
    expect(counts.length).toBeGreaterThan(0);
    // The pick is outlined with rect() or strokeRect() only when it is somewhere else.
    expect(calls.slice(edge).some(c => c.op === 'strokeRect' && c.stroke === 'paper')).toBe(false);
    const elsewhere = draw(rope, newDay.t, { kg: 25, reps: 20 }).calls;
    expect(elsewhere.filter(c => c.op === 'rect').length).toBeGreaterThan(calls.filter(c => c.op === 'rect').length);
  });

  it('uses the accent for nothing else', () => {
    for (const subject of coast.lifts) {
      const { calls, frame } = draw(subject, subject.lastT, null, 1280, 560);
      expect(calls.some(c => c.op === 'fill' && c.fill === 'accent')).toBe(frame.before !== null);
      if (!frame.before) expect(calls.some(c => c.fill === 'accent' || c.stroke === 'accent')).toBe(false);
    }
  });
});

describe('the date of a picked spot', () => {
  const tagLines = (calls: Call[]) => calls.filter(c => c.op === 'stroke' && c.stroke === 'ink' && c.width === 2 && c.path.length === 2).map(c => c.path);

  it('has a line that no edge date and no "never done" touches', () => {
    let lines = 0;
    for (const [width, height] of [[390, 460], [1280, 560]] as const) for (const subject of coast.lifts.slice(0, 20)) for (const { corner, t } of subject.events.slice(-6)) {
      const { calls } = draw(subject, t, corner, width, height);
      const boxes = tagLines(calls).flatMap(([a, b]) => boxesAlong([{ x: a![0], y: a![1] }, { x: b![0], y: b![1] }], 2));
      if (boxes.length > 0) lines++;
      for (const { args: [text, x, y] } of calls.filter(c => c.op === 'fillText')) {
        const never = text === 'never done';
        if (!never && !/^\d+ [A-Z][a-z]{2}( \d{4})?$/.test(String(text))) continue;
        const w = String(text).length * 5.5;
        const left = Number(x) - (never ? w / 2 : 0);
        expect(boxes.some(b => b.x < left + w && b.x + b.w > left && b.y < Number(y) + 6 && b.y + b.h > Number(y) - 6)).toBe(false);
      }
    }
    expect(lines).toBeGreaterThan(20);
  });

  it('is not written a second time at the same corner', () => {
    const corner = pulldown.edge.at(-1)!;
    const when = dateText(engine.firstReached(pulldown, corner.kg, corner.reps, pulldown.lastT)!.mark.t);
    const texts = (pick: Corner | null) => draw(pulldown, pulldown.lastT, pick, 1280, 460).calls.filter(c => c.op === 'fillText').map(c => String(c.args[0]));
    expect(texts(null)).toContain(when);
    expect(texts(corner)).toContain(`First ${when}`);
    expect(texts(corner)).not.toContain(when);
  });

  it('leaves the counts beside the first set whole where rows are close together', () => {
    const { calls, layout, chart } = draw(pulldown, pulldown.lastT, { kg: 60, reps: 10 }, 390, 360);
    expect(layout.ch).toBeLessThan(16);
    const by = engine.firstReached(pulldown, 60, 10, pulldown.lastT)!.mark;
    const { col, row } = cellOfCorner(chart.grid, by);
    const flat = calls.filter(c => c.op === 'rect').map(c => c.args as number[]);
    expect(flat.some(([x, y, , h]) => Math.abs(x! - xOf(layout, col)) < 1 && Math.abs(y! - yOf(layout, row + 1)) < 0.01 && Math.abs(h! - layout.ch) < 0.01)).toBe(true);
    for (const [a, b] of tagLines(calls)) expect(Math.hypot(a![0] - b![0], a![1] - b![1])).toBeGreaterThanOrEqual(6);
  });
});

type Rect = { x: number; y: number; w: number; h: number };
const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Dates written on dashed lines. They are drawn at the origin of a moved and perhaps turned canvas. */
function yearLabels(calls: Call[]) {
  return calls.flatMap((c, i) => {
    if (c.op !== 'strokeText') return [];
    const turned = calls[i - 1]!.op === 'rotate';
    const [x, y] = calls[i - (turned ? 2 : 1)]!.args as [number, number];
    const w = String(c.args[0]).length * 5.5;
    return [{ text: String(c.args[0]), x, turned, box: turned ? { x: x - 6, y: y - w, w: 12, h: w } : { x, y: y - 6, w, h: 12 } }];
  });
}
const SIZES = [[390, 360], [360, 200], [1280, 560]] as const;

describe('the names of the grounds', () => {
  const NAMES = ['lately', 'before', 'retired'];
  const written = (calls: Call[]) => calls.filter(c => c.op === 'fillText' && NAMES.includes(String(c.args[0]))).map(c => {
    const w = String(c.args[0]).length * 5.5;
    return { name: String(c.args[0]), box: { x: Number(c.args[1]) - w / 2, y: Number(c.args[2]) - 6, w, h: 12 } };
  });

  it('stand on their own colour, and touch no count, line, date or pick', () => {
    const seen = { lately: 0, before: 0, retired: 0 } as Record<string, number>;
    for (const [width, height] of SIZES) for (const subject of coast.lifts.slice(0, 20)) for (const pick of [null, { kg: subject.weights[0]!, reps: 2 }, { kg: subject.weights[1]!, reps: 8 }]) for (const retired of [false, true]) {
      const t = subject.lastT + (retired ? 61 * 86_400_000 : 0);
      const { calls, layout, chart, frame } = draw(subject, t, pick, width, height, retired);
      const lines = tidelines(chart, frame).flatMap(line => stairPoints(layout, line.heights).slice(1).map(([x, y], i) => {
        const [px, py] = stairPoints(layout, line.heights)[i]!;
        return { x: Math.min(x, px), y: Math.min(y, py), w: Math.abs(x - px), h: Math.abs(y - py) };
      }));
      const texts = calls.filter(c => c.op === 'fillText' && !NAMES.includes(String(c.args[0])) && Number(c.args[1]) > layout.plot.x && Number(c.args[2]) < layout.plot.y + layout.plot.h)
        .map(c => ({ x: Number(c.args[1]) - 2, y: Number(c.args[2]) - 4, w: 4, h: 8 }));
      const dots = calls.filter(c => c.op === 'arc').map(c => { const [x, y, r] = c.args as [number, number, number]; return { x: x - r, y: y - r, w: r * 2, h: r * 2 }; });
      for (const { name, box } of written(calls)) {
        seen[name]!++;
        expect(['retired'].includes(name)).toBe(frame.retired);
        for (const x of [box.x, box.x + box.w]) for (const y of [box.y, box.y + box.h]) {
          const col = Math.floor((x - xOf(layout, 0)) / layout.cw);
          const row = Math.floor((yOf(layout, 0) - y) / layout.ch);
          const wet = row < frame.tideHeights[col]!;
          expect(row >= 0 && row < frame.edgeHeights[col]!).toBe(true);
          expect(wet).toBe(name === 'lately');
          if (name === 'lately' && frame.before) expect(row).toBeLessThan(frame.before[col]!);
        }
        for (const other of [...lines, ...texts, ...dots, ...yearLabels(calls).map(l => l.box)]) expect(meet(other, box), `${subject.title} ${name} ${width}`).toBe(false);
      }
    }
    expect(seen.lately).toBeGreaterThan(40);
    expect(seen.before).toBeGreaterThan(40);
    expect(seen.retired).toBeGreaterThan(40);
  });

  it('do not hop while a replay runs, and move only when they have to', () => {
    const words: WordSpots = new Map();
    let moves = 0;
    let days = 0;
    let last = '';
    for (let t = pulldown.firstT; t < pulldown.lastT; t += 86_400_000) {
      const { calls } = draw(pulldown, t, null, 390, 360, false, words);
      const spot = written(calls).find(w => w.name === 'before');
      if (!spot) continue;
      const now = `${spot.box.x}/${spot.box.y}`;
      if (last && now !== last) moves++;
      last = now;
      days++;
    }
    expect(days).toBeGreaterThan(300);
    expect(moves).toBeLessThan(days / 10);
  });
});

describe('the dates on the dashed lines', () => {
  it('never share one stretch, end to end, as if they were a range', () => {
    let labels = 0;
    let joined = 0;
    for (const [width, height] of SIZES) for (const subject of coast.lifts) for (const t of [subject.lastT, ...subject.events.slice(-4).map(e => e.t)]) {
      const found = yearLabels(draw(subject, t, null, width, height).calls);
      labels += found.length;
      joined += found.filter(l => /and/.test(l.text)).length;
      found.forEach((a, i) => found.slice(i + 1).forEach(b => {
        expect(meet(a.box, b.box)).toBe(false);
        if (a.turned && b.turned) expect(Math.abs(a.x - b.x), `${subject.title}: ${a.text}, ${b.text}`).toBeGreaterThanOrEqual(14);
      }));
    }
    expect(labels).toBeGreaterThan(100);
    expect(joined).toBeGreaterThan(0);
  });
  it('name years without a dash', () => {
    expect([[2025], [2024, 2025], [2022, 2023, 2024], [2021, 2023, 2024]].map(endsOf)).toEqual(['End of 2025', 'Ends of 2024 and 2025', 'Ends of 2022 to 2024', 'Ends of 2021, 2023 and 2024']);
  });
});

describe('clearParts', () => {
  const down = [{ x: 0, y: 0 }, { x: 0, y: 40 }] as const;
  it('stops at counts and drops specks', () => {
    expect(clearParts(down, [])).toEqual([down]);
    expect(clearParts(down, [{ x: 0, y: 20, w: 4, h: 5 }])).toEqual([[{ x: 0, y: 0 }, { x: 0, y: 15 }], [{ x: 0, y: 25 }, { x: 0, y: 40 }]]);
    expect(clearParts(down, [{ x: 0, y: 14, w: 4, h: 5 }, { x: 0, y: 27, w: 4, h: 5 }])).toEqual([[{ x: 0, y: 0 }, { x: 0, y: 9 }], [{ x: 0, y: 32 }, { x: 0, y: 40 }]]);
    expect(clearParts(down, [{ x: 9, y: 20, w: 4, h: 5 }])).toEqual([down]);
  });
});

describe('the key', () => {
  it('explains the counts as they are drawn', () => {
    const texts = (counts: 'numbers' | 'dots') => legend(pulldown, engine, { t: pulldown.lastT, units: 'kg', counts }).map(i => `${i.kind}: ${i.text}`).join('\n');
    expect(texts('numbers')).toContain('number: Sets logged there\n');
    expect(texts('numbers')).toContain('Underlined');
    expect(texts('numbers')).not.toMatch(/dot|[Rr]inged/);
    expect(texts('dots')).toContain('dots: Sets logged there, larger for more');
    expect(texts('dots')).toContain('Ringed');
    expect(texts('dots')).not.toMatch(/number|Underlined/);
  });
});
