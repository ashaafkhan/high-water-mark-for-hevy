import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, lifterNames, lifters } from '../../tests/fixtures/lifters';
import { engine } from '../engine';
import { liftState, tideWindow } from '../insights';
import type { Corner, Lift, MapOptions, Workout } from '../types';
import { describeCell, describeMap, legend } from './describe';
import { dateText, weightNumber } from './format';
import { buildChart, compactKey, frameAt, frameKey, tidelines, type Chart } from './frame';
import {
  buildGrid, cellOfCorner, centreOf, cornerOfCell, cornerRadius, heights, hitTest, HOME, insetStair, makeLayout, reveal, stairPoints, TOUCH_CELL, xOf, yOf, zoomAt, type Layout, type Point,
} from './geometry';
import type { Scene } from './paint';

const DAY = 86_400_000;
const sample = JSON.parse(readFileSync(new URL('../../public/sample.json', import.meta.url), 'utf8')) as Workout[];
const sampleCoast = engine.buildCoast(sample);
const everyLift = [...sampleCoast.lifts, ...lifterNames.flatMap(name => engine.buildCoast(lifters[name]()).lifts.slice(0, 6))];
const sampleLift = (title: string) => sampleCoast.lifts.find(l => l.title === title)!;
const pulldown = sampleLift('Lat Pulldown (Cable)');
const dense = sampleCoast.lifts.reduce((a, l) => (l.weights.length > a.weights.length ? l : a));

/** Even-odd test against the closed staircase, as the canvas fills it. */
function inside(points: Point[], layout: Layout, x: number, y: number): boolean {
  if (points.length === 0) return false;
  const ring: Point[] = [...points, [points[0]![0], yOf(layout, 0)]];
  let odd = false;
  ring.forEach(([x1, y1], i) => {
    const [x2, y2] = ring[(i + 1) % ring.length]!;
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) odd = !odd;
  });
  return odd;
}

/** Cells where the drawn staircases disagree with the engine. */
function mismatches(chart: Chart, t: number, width = 390, height = 460): string[] {
  const { lift, grid } = chart;
  const frame = frameAt(chart, engine, t);
  const layout = makeLayout(width, height, grid, false);
  const edge = engine.edgeAt(lift, t);
  const tide = engine.tideAt(lift, t, tideWindow(lift, t));
  const [land, water] = [stairPoints(layout, frame.edgeHeights), stairPoints(layout, frame.tideHeights)];
  const wrong: string[] = [];
  grid.cols.forEach((kg, col) => grid.rows.forEach((reps, row) => {
    const { x, y } = centreOf(layout, { col, row });
    if (inside(land, layout, x, y) !== engine.isReached(edge, kg, reps)) wrong.push(`edge ${kg}x${reps} at ${t}`);
    if (inside(water, layout, x, y) !== engine.isReached(tide, kg, reps)) wrong.push(`tide ${kg}x${reps} at ${t}`);
  }));
  return wrong;
}

describe('the picture equals the engine', () => {
  it('for every mapped lift of the sample and the fixtures, at times through its history', () => {
    const wrong = everyLift.flatMap(lift => {
      const chart = buildChart(lift, engine);
      const from = lift.firstT - DAY;
      const to = lift.lastT + 40 * DAY;
      return Array.from({ length: 12 }, (_, i) => from + ((to - from) * i) / 11).flatMap(t => mismatches(chart, t));
    });
    expect(everyLift.length).toBeGreaterThan(60);
    expect(wrong).toEqual([]);
  });

  it('just before, at and after every set of a lift, and when each set leaves the tide', () => {
    const lift = engine.buildCoast(lifters.fiveWorkouts()).lifts[0]!;
    const chart = buildChart(lift, engine);
    const times = lift.marks.flatMap(m => [m.t - 1, m.t, m.t + 1, ...[14, 21, 28].flatMap(d => [m.t + d * DAY - 1, m.t + d * DAY, m.t + d * DAY + 1])]);
    expect(times.flatMap(t => mismatches(chart, t))).toEqual([]);
  });

  it('gives frames that look different different keys', () => {
    const chart = buildChart(pulldown, engine);
    const looks = new Map<string, string>();
    for (let t = pulldown.firstT - DAY; t < pulldown.lastT + 60 * DAY; t += DAY / 2) {
      const f = frameAt(chart, engine, t);
      const look = JSON.stringify([f.edgeHeights, f.tideHeights, f.seen, f.before, tidelines(chart, f).map(l => l.label)]);
      expect(looks.get(frameKey(f)) ?? look).toBe(look);
      looks.set(frameKey(f), look);
    }
  });

  it('repaints a small map only when its picture changes', () => {
    const chart = buildChart(pulldown, engine);
    const looks = new Map<string, string>();
    const [full, small] = [new Set<string>(), new Set<string>()];
    for (let t = pulldown.firstT - DAY; t < pulldown.lastT + 60 * DAY; t += DAY / 2) {
      const f = frameAt(chart, engine, t);
      const look = JSON.stringify([f.edgeHeights, f.tideHeights, f.before, f.retired]);
      expect(looks.get(compactKey(f)) ?? look).toBe(look);
      looks.set(compactKey(f), look);
      full.add(frameKey(f));
      small.add(compactKey(f));
    }
    expect(small.size).toBeLessThan(full.size * 0.6);
  });
});

describe('geometry', () => {
  it('gives every logged set its own column and row, and land above the best rep count', () => {
    for (const lift of everyLift) {
      const { rows, cols, denseRows } = buildGrid(lift);
      const best = Math.max(...lift.marks.map(m => m.reps));
      expect(cols).toBe(lift.weights);
      expect(lift.marks.every(m => rows.includes(m.reps))).toBe(true);
      expect(rows.at(-1)).toBeGreaterThan(best);
      expect(rows.slice(0, denseRows)).toEqual(Array.from({ length: denseRows }, (_, i) => i + 1));
      expect(rows.every((r, i) => i === 0 || r > rows[i - 1]!)).toBe(true);
    }
  });

  it('spaces weights evenly and fits them in the plot', () => {
    const grid = buildGrid(dense);
    const l = makeLayout(390, 460, grid, false);
    const lefts = grid.cols.map((_, i) => xOf(l, i));
    expect(lefts.every((x, i) => i === 0 || Math.abs(x - lefts[i - 1]! - l.cw) < 1e-6)).toBe(true);
    expect(xOf(l, grid.cols.length)).toBeLessThanOrEqual(l.plot.x + l.plot.w);
  });

  it('keeps rounded corners away from cell centres', () => {
    for (const lift of everyLift) {
      const l = makeLayout(390, 460, buildGrid(lift), false);
      const r = cornerRadius(l);
      const [dx, dy] = [r - l.cw / 2, r - l.ch / 2];
      expect(dx <= 0 || dy <= 0 || dx * dx + dy * dy < r * r).toBe(true);
    }
  });

  it('draws nothing for an empty edge and ends at the baseline otherwise', () => {
    const grid = buildGrid(pulldown);
    const l = makeLayout(390, 460, grid, false);
    expect(stairPoints(l, heights(grid, []))).toEqual([]);
    const points = stairPoints(l, heights(grid, pulldown.edge));
    expect(points.at(-1)![1]).toBe(yOf(l, 0));
    expect(points.every(([, y]) => y >= l.plot.y)).toBe(true);
  });
});

describe('shore bands', () => {
  it('stay inside the tide and never cross the left side or the baseline', () => {
    const lift = pulldown;
    const l = makeLayout(1280, 600, buildGrid(lift), false);
    const shore = stairPoints(l, heights(buildGrid(lift), lift.edge));
    expect(insetStair(shore, 0)).toEqual(shore);
    const inner = insetStair(shore, 12);
    expect(inner[0]![0]).toBe(l.plot.x);
    expect(inner.at(-1)![1]).toBe(yOf(l, 0));
    for (const [i, [x, y]] of inner.entries()) {
      expect(x).toBeGreaterThanOrEqual(l.plot.x);
      expect(y).toBeLessThanOrEqual(yOf(l, 0));
      expect(x <= shore[i]![0] && y >= shore[i]![1]).toBe(true);
    }
  });
});

describe('hit testing', () => {
  const grid = buildGrid(dense);

  it('finds the cell drawn at a point, at any zoom', () => {
    const base = makeLayout(390, 460, grid, false);
    for (const view of [HOME, zoomAt(base, 3, 200, 200), zoomAt(base, 99, 380, 20)]) {
      const l = makeLayout(390, 460, grid, false, view);
      grid.cols.forEach((_, col) => grid.rows.forEach((__, row) => {
        const { x, y } = centreOf(l, { col, row });
        const visible = x >= l.plot.x && x <= l.plot.x + l.plot.w && y >= l.plot.y && y <= l.plot.y + l.plot.h;
        expect(hitTest(l, grid, x, y)).toEqual(visible ? { col, row } : null);
      }));
    }
  });

  it('snaps near misses to the outer cells and ignores the rest', () => {
    const l = makeLayout(390, 460, grid, false);
    const floor = l.plot.y + l.plot.h;
    expect(hitTest(l, grid, l.plot.x - 6, floor + 6, 10)).toEqual({ col: 0, row: 0 });
    expect(hitTest(l, grid, l.plot.x - 6, floor + 6)).toBeNull();
    expect(hitTest(l, grid, l.plot.x - 20, 200, 10)).toBeNull();
  });

  it('answers for the heaviest weight in the open land past it', () => {
    const one = engine.buildCoast(lifters.oneWorkout()).lifts[0]!;
    const small = buildGrid(one);
    const l = makeLayout(390, 460, small, false);
    const found = hitTest(l, small, l.plot.x + l.plot.w - 5, l.plot.y + 5);
    expect(found).toEqual({ col: small.cols.length - 1, row: small.rows.length - 1 });
    expect(engine.isReached(one.edge, cornerOfCell(small, found!).kg, cornerOfCell(small, found!).reps)).toBe(false);
  });

  it('zooms until cells are comfortable to touch, holding the point under the finger', () => {
    const l = makeLayout(390, 460, grid, false);
    expect(l.cw).toBeLessThan(TOUCH_CELL);
    const zoomed = makeLayout(390, 460, grid, false, zoomAt(l, 100, 200, 220));
    expect(Math.min(zoomed.cw, zoomed.ch)).toBeGreaterThanOrEqual(TOUCH_CELL - 1e-6);
    expect(hitTest(zoomed, grid, 200, 220)).toEqual(hitTest(l, grid, 200, 220));
  });

  it('brings a cell into view for keyboard use', () => {
    const l = makeLayout(390, 460, grid, false, { zoom: 5, panX: 0, panY: 0 });
    const cell = { col: grid.cols.length - 1, row: grid.rows.length - 1 };
    const shown = makeLayout(390, 460, grid, false, reveal(l, cell));
    const { x, y } = centreOf(shown, cell);
    expect(hitTest(shown, grid, x, y)).toEqual(cell);
  });

  it('turns cells into corners and back', () => {
    grid.cols.forEach((_, col) => grid.rows.forEach((__, row) => expect(cellOfCorner(grid, cornerOfCell(grid, { col, row }))).toEqual({ col, row })));
  });
});

describe('tidelines and new ground', () => {
  it('shows only finished years, with the edge as it stood then', () => {
    const chart = buildChart(pulldown, engine);
    const frame = frameAt(chart, engine, pulldown.lastT);
    const lines = tidelines(chart, frame);
    expect(lines.map(l => l.label)).toEqual(['End of 2024', 'End of 2025']);
    for (const line of lines) expect(line.heights).toEqual(heights(chart.grid, engine.edgeAt(pulldown, line.t)));
    expect(tidelines(chart, frameAt(chart, engine, new Date(2025, 5, 1).getTime())).map(l => l.label)).toEqual(['End of 2024']);
  });

  it('claims new ground only on a day that moved the edge, after three earlier days', () => {
    const chart = buildChart(pulldown, engine);
    const event = pulldown.events.at(-1)!;
    const frame = frameAt(chart, engine, event.t);
    expect(frame.before).not.toBeNull();
    expect(frame.edgeHeights.some((h, i) => h > frame.before![i]!)).toBe(true);
    expect(frameAt(chart, engine, pulldown.firstT).before).toBeNull();
  });

  it('mutes a retired lift only once 60 days have passed since its last set', () => {
    const chart = buildChart(pulldown, engine);
    expect(frameAt(chart, engine, pulldown.lastT + 61 * DAY, true).retired).toBe(true);
    expect(frameAt(chart, engine, pulldown.lastT + 59 * DAY, true).retired).toBe(false);
    expect(frameAt(chart, engine, pulldown.lastT + 61 * DAY).retired).toBe(false);
  });

  it('mutes a lift that was retired then and has been trained again since', () => {
    let checked = 0;
    for (const lift of sampleCoast.lifts) {
      const chart = buildChart(lift, engine);
      lift.marks.forEach((mark, i) => {
        const next = lift.marks[i + 1];
        if (!next || next.t - mark.t < 100 * DAY) return;
        for (const t of [next.t - 1, mark.t + 1, next.t]) {
          const retired = liftState(lift, sampleCoast, t) === 'retired';
          expect(frameAt(chart, engine, t, retired).retired).toBe(retired);
          if (retired) checked++;
        }
      });
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe('describe', () => {
  it('states the edge, the tide with its window, and the last-done date', () => {
    const t = sampleCoast.lastT;
    const text = describeMap(pulldown, engine, { t, units: 'kg' });
    for (const { kg, reps } of engine.edgeAt(pulldown, t)) expect(text).toMatch(new RegExp(`${reps}( reps?)? up to ${weightNumber(kg, 'kg')} kg`));
    expect(text).toContain(`the last ${tideWindow(pulldown, t)} days`);
    expect(text).toContain(`Last done ${dateText(pulldown.lastT)}, with `);
    for (const { kg, reps } of pulldown.marks.filter(m => m.t === pulldown.lastT)) expect(text).toContain(`${weightNumber(kg, 'kg')} kg × ${reps}`);
    expect(text).not.toMatch(/square|%|!/);
  });

  it('says so when the tide is out, when a lift is retired, and before the first set', () => {
    const t = pulldown.lastT + 90 * DAY;
    expect(describeMap(pulldown, engine, { t, units: 'kg' })).toContain('nothing counts as done lately');
    expect(describeMap(pulldown, engine, { t, units: 'kg', retired: true })).toContain(`Retired. Last done ${dateText(pulldown.lastT)}.`);
    expect(describeMap(pulldown, engine, { t: pulldown.firstT - DAY, units: 'kg' })).toContain('No sets by then');
  });

  it('describes a cell the way the engine sees it', () => {
    const at = { t: pulldown.lastT, units: 'kg' as const };
    const best = pulldown.edge.at(-1)!;
    const first = engine.firstReached(pulldown, best.kg, best.reps, at.t)!;
    expect(describeCell(pulldown, engine, best, at)).toContain(`First reached ${dateText(first.mark.t)}.`);
    expect(describeCell(pulldown, engine, { kg: best.kg, reps: 99 }, at)).toContain('Never done by');
  });

  it('keeps awkward titles as plain text and never breaks on any lift', () => {
    for (const lift of everyLift) {
      const at = { t: Math.min(FIXTURE_NOW, lift.lastT), units: 'lb' as const };
      expect(describeMap(lift, engine, at).startsWith(lift.title)).toBe(true);
      expect(`${describeMap(lift, engine, at)} ${legend(lift, engine, at).map(i => i.text).join(' ')}`).not.toMatch(/undefined|NaN|null/);
    }
  });

  it('explains the lines and colours in view', () => {
    const texts = legend(pulldown, engine, { t: pulldown.lastT, units: 'kg' }).map(i => i.text);
    expect(texts).toContain('Where the high-water mark stood: end of 2024 and end of 2025');
    expect(texts).toContain(`Matched or beaten in the last ${tideWindow(pulldown, pulldown.lastT)} days`);
  });

  it('keeps the accent colour for new ground', () => {
    for (const lift of everyLift) for (const t of [lift.firstT, lift.lastT, ...lift.events.slice(-3).map(e => e.t)]) {
      const accent = legend(lift, engine, { t, units: 'kg' }).filter(i => i.colour === '--map-accent').map(i => i.text);
      expect(accent.every(text => text.startsWith('New ground'))).toBe(true);
      expect(accent.length).toBe(frameAt(buildChart(lift, engine), engine, t).before ? 1 : 0);
    }
  });

  it('writes pounds as they were on the plate', () => {
    expect(weightNumber(61.23, 'lb')).toBe('135');
    expect(weightNumber(1.25, 'kg')).toBe('1.25');
    expect(weightNumber(61.235, 'kg')).toBe('61.2');
  });
});

// ---------- The view itself, with a stand-in for the browser ----------

const painted = vi.hoisted(() => [] as Scene[]);
vi.mock('./paint', () => ({ paint: (_: unknown, scene: Scene) => painted.push(scene) }));

describe('createMap', () => {
  let frames: ((now: number) => void)[] = [];
  let clock = 0;
  const tick = (ms = 16) => {
    clock += ms;
    const run = frames;
    frames = [];
    run.forEach(f => f(clock));
  };

  beforeEach(() => {
    painted.length = 0;
    frames = [];
    clock = 0;
    class Observer { observe() {} disconnect() {} }
    vi.stubGlobal('ResizeObserver', Observer);
    vi.stubGlobal('MutationObserver', Observer);
    vi.stubGlobal('requestAnimationFrame', (f: (now: number) => void) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    vi.stubGlobal('window', { devicePixelRatio: 2, matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }), scrollY: 0 });
    vi.stubGlobal('document', { documentElement: {}, fonts: { load: () => new Promise(() => {}) } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const options = (t: number, more: Partial<MapOptions> = {}): MapOptions =>
    ({ units: 'kg', t, showMarks: true, showTidelines: true, selected: null, compact: false, reducedMotion: false, ...more });

  async function open(lift: Lift, more: Partial<MapOptions> = {}) {
    const { createMap } = await import('./index');
    const canvas = Object.assign(new EventTarget(), {
      clientWidth: 390, clientHeight: 460, clientLeft: 0, clientTop: 0, width: 0, height: 0, style: {}, dataset: {}, tabIndex: -1,
      getContext: () => ({}), hasAttribute: () => false, getBoundingClientRect: () => ({ left: 100, top: 50, width: 390, height: 460 }),
    });
    const map = createMap(canvas as unknown as HTMLCanvasElement, engine);
    map.update(lift, options(lift.lastT, more));
    return { map, canvas };
  }

  it('shows the engine edge and tide at the reported time in every replay frame', async () => {
    const { map } = await open(pulldown);
    const seen: number[] = [];
    const done = map.replay(pulldown.firstT, pulldown.lastT, 5000, t => {
      seen.push(t);
      const { edge, tide } = painted.at(-1)!.frame;
      expect(edge).toEqual(engine.edgeAt(pulldown, t));
      expect(tide).toEqual(engine.tideAt(pulldown, t, tideWindow(pulldown, t)));
    });
    while (frames.length) tick();
    await done;
    expect(seen.length).toBeGreaterThan(300);
    expect(seen[0]).toBe(pulldown.firstT);
    expect(seen.at(-1)).toBe(pulldown.lastT);
    expect(painted.length).toBeLessThan(seen.length + 2);
  });

  it('keeps playing when the app updates with the time just shown, and stops when it asks for another', async () => {
    const { map } = await open(pulldown);
    let last = 0;
    let ended = false;
    void map.replay(pulldown.firstT, pulldown.lastT, 5000, t => { last = t; map.update(pulldown, options(t)); }).then(() => { ended = true; });
    for (let i = 0; i < 20; i++) tick();
    await Promise.resolve();
    expect(ended).toBe(false);
    map.update(pulldown, options(pulldown.firstT));
    await Promise.resolve();
    await Promise.resolve();
    expect(ended).toBe(true);
    const stoppedAt = last;
    tick();
    expect(last).toBe(stoppedAt);
    expect(painted.at(-1)!.frame.t).toBe(pulldown.firstT);
  });

  it('leaves the border of a small map alone while only its inside changes', async () => {
    const { map } = await open(pulldown, { compact: true });
    expect(painted.at(-1)!.insideOnly).toBe(false);
    const before = painted.length;
    map.update(pulldown, options(pulldown.lastT + DAY / 2, { compact: true }));
    expect(painted.length).toBe(before);
    map.update(pulldown, options(pulldown.lastT + 40 * DAY, { compact: true }));
    expect(painted.at(-1)!.insideOnly).toBe(true);
    map.update(pulldown, options(pulldown.firstT, { compact: true }));
    expect(painted.at(-1)!.insideOnly).toBe(false);
    map.update(pulldown, options(pulldown.firstT, { compact: true, units: 'lb' }));
    expect(painted.at(-1)!.insideOnly).toBe(false);
  });

  it('goes straight to the end when motion is reduced', async () => {
    const { map } = await open(pulldown, { reducedMotion: true });
    const seen: number[] = [];
    await map.replay(pulldown.firstT, pulldown.lastT, 5000, t => seen.push(t));
    expect(seen).toEqual([pulldown.lastT]);
  });

  it('matches the backing store to the screen and finds cells in client coordinates', async () => {
    const { map, canvas } = await open(pulldown);
    expect([canvas.width, canvas.height]).toEqual([780, 920]);
    const { layout, chart } = painted.at(-1)!;
    const { x, y } = centreOf(layout, { col: 3, row: 9 });
    expect(map.cellAt(100 + x, 50 + y)).toEqual<Corner>({ kg: chart.grid.cols[3]!, reps: 10 });
    expect(map.cellAt(0, 0)).toBeNull();
  });

  it('says on the canvas whether counts are numbers or dots, and tells of each change', async () => {
    const { map, canvas } = await open(pulldown);
    const data = canvas.dataset as Record<string, string | undefined>;
    expect(data.counts).toBe('numbers');
    let told = 0;
    canvas.addEventListener('countstyle', () => told++);
    canvas.clientHeight = 200;
    map.resize();
    expect([data.counts, told]).toEqual(['dots', 1]);
    map.update(pulldown, options(pulldown.lastT, { compact: true }));
    expect([data.counts, told]).toEqual([undefined, 2]);
  });

  it('settles a replay on destroy and paints nothing after', async () => {
    const { map } = await open(pulldown);
    const done = map.replay(pulldown.firstT, pulldown.lastT, 5000, () => {});
    map.destroy();
    await done;
    const count = painted.length;
    tick();
    expect(painted.length).toBe(count);
  });
});
