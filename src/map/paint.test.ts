// What ends up on the canvas, read from the calls made to it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { engine } from '../engine';
import type { Corner, Lift, Workout } from '../types';
import { legend } from './describe';
import { dateText } from './format';
import { buildChart, frameAt } from './frame';
import { cellOfCorner, centreOf, makeLayout, xOf, yOf } from './geometry';
import { boxesAlong, clearParts, paint } from './paint';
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

function draw(subject: Lift, t: number, selected: Corner | null, width = 390, height = 460) {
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
  const frame = frameAt(chart, engine, t);
  const layout = makeLayout(width, height, chart.grid, false);
  const options = { units: 'kg' as const, t, showMarks: true, showTidelines: true, selected, compact: false, reducedMotion: true };
  paint(ctx as unknown as CanvasRenderingContext2D, { chart, frame, layout, options, engine, theme, crosshair: null, ratio: 1 });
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
