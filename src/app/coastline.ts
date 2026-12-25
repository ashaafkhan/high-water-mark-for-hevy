// All lifts in use as one coastline, the poster's picture made to move. Lifts lie side by side along the two shores of a
// channel. The bar down the middle of the water has one block for each weight, and reps rise away from it on both sides.
import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { buildChart, frameAt, readTheme, type Frame, type MapChart, type MapTheme } from './adapters/map';
import type { Book } from './book';
import { h, name, swap } from './dom';
import { amount } from './format';
import type { Lift, Units } from '../types';

const MOST_REPS = 26;
const SPINE = 7;
/** Room for the rep numbers on both sides, at the usual text size. */
const SIDE_ROOM = 28;

/** Large browser text needs room in the picture too. 1 at the usual 16 px. */
const textScale = () => (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16;
const numerals = ({ figures }: MapTheme, scale: number) => `500 ${13 * scale}px ${figures}, "Arial Narrow", sans-serif`;

/** "Lat Pulldown (Cable)" without the equipment. */
export const withoutKit = (title: string) => title.replace(/\s*\([^()]*\)\s*$/, '').trim() || title;
/** Names for the picture: the whole name, and a shorter one only where no other lift on the picture could be meant. */
export function shortNames(titles: string[]): (string | null)[] {
  const short = titles.map(withoutKit);
  return short.map((s, i) => (s !== titles[i] && short.filter(o => o.toLowerCase() === s.toLowerCase()).length === 1 ? s : null));
}

interface Bay { lift: Lift; chart: MapChart; x: number; w: number; spots: { x: number; reps: number; t: number }[]; link: HTMLAnchorElement; label: HTMLElement; short: string | null }
interface Shore { bays: Bay[]; base: number; up: 1 | -1 }
interface Step { x0: number; x1: number; h: number }

/** A lift with many weights gets more shore, within limits, so that every name has room. */
const reach = (lift: Lift) => Math.min(20, lift.weights.length) + 10;

/** Splits the list, in order, into `count` runs of nearly equal length. */
export function partition<T>(items: T[], size: (item: T) => number, count: number): T[][] {
  const runs: T[][] = [];
  let rest = items.reduce((sum, item) => sum + size(item), 0);
  let from = 0;
  for (let left = count; left > 0; left--) {
    let to = from;
    let sum = 0;
    const goal = rest / left;
    while (to < items.length - (left - 1) && (to === from || left === 1 || sum + size(items[to]!) / 2 <= goal)) sum += size(items[to++]!);
    runs.push(items.slice(from, to));
    rest -= sum;
    from = to;
  }
  return runs.filter(run => run.length > 0);
}

export interface Coastline { el: HTMLElement; show(t: number): void; destroy(): void }

export function createCoastline(book: Book, lifts: Lift[], units: Units, hrefFor: (lift: Lift, t: number) => string): Coastline {
  const canvas = h('canvas', { class: 'coast-canvas' });
  // The maps below carry the same links and the same facts as text, so this picture is left out of the reading order.
  const el = h('div', { class: 'coast', 'aria-hidden': 'true' }, canvas);
  const ctx = canvas.getContext('2d')!;
  let t = book.now;
  // Its size follows the browser's text size, which can change while the page is open.
  const probe = h('span', { class: 'coast-probe' });
  el.append(probe);
  const short = shortNames(lifts.map(l => l.title.trim()));
  const bays: Bay[] = lifts.map((lift, n) => {
    const { weights } = lift;
    const range = weights.length === 1 ? `${amount(weights[0]!, units)} ${units}` : `${amount(weights[0]!, units)} to ${amount(weights.at(-1)!, units)} ${units}`;
    const label = h('span', { class: 'bay-name' }, name(lift.title));
    const link = h('a', { class: 'bay', tabindex: '-1', title: lift.title }, h('span', { class: 'bay-text' }, label, h('span', { class: 'bay-range' }, range)));
    link.href = hrefFor(lift, t);
    // The address follows the timeline when somebody is about to use it, not on every frame.
    link.addEventListener('pointerenter', () => { link.href = hrefFor(lift, t); });
    el.append(link);
    const seen = new Map<string, { x: number; reps: number; t: number }>();
    for (const m of lift.marks) {
      const x = weights.findLastIndex(w => w <= m.kg + 0.05);
      const reps = Math.min(Math.floor(m.reps), MOST_REPS);
      if (!seen.has(`${x}/${reps}`)) seen.set(`${x}/${reps}`, { x, reps, t: m.t });
    }
    return { lift, chart: buildChart(lift, engine), x: 0, w: 0, spots: [...seen.values()], link, label, short: short[n]! };
  });
  const cap = Math.min(MOST_REPS, Math.max(...lifts.flatMap(l => l.edge.map(c => Math.floor(c.reps)))));
  const over = lifts.some(l => l.edge.some(c => c.reps > cap));

  let shores: Shore[] = [];
  let theme: MapTheme | null = null;
  let size = { w: 0, h: 0 };
  let row = 5;
  let scale = 1;
  let SIDE = SIDE_ROOM;
  let painted = '';

  /** Writes the name as large and as whole as its stretch allows, and gives the height it takes. Never cuts a word that tells two lifts apart. */
  function fitName({ lift, label, short, link, w }: Bay): number {
    link.style.width = `${w}px`;
    const ways = [[lift.title, false], [lift.title, true], ...(short ? [[short, false], [short, true]] as const : [])] as const;
    label.style.webkitLineClamp = 'none';
    label.classList.remove('broken');
    for (const lines of [2, 3, 4]) {
      for (const [text, small] of ways) {
        swap(label, name(text));
        label.classList.toggle('small', small);
        const line = parseFloat(getComputedStyle(label).lineHeight);
        if (label.scrollWidth <= label.clientWidth && label.clientHeight <= line * (lines + 0.4)) return (label.parentElement!).offsetHeight;
      }
    }
    // Only a name of extraordinary length, or without any spaces, gets here.
    label.classList.add('broken');
    label.style.webkitLineClamp = '4';
    return label.parentElement!.offsetHeight;
  }

  function layout() {
    const w = el.clientWidth;
    if (w < 1) return;
    const wide = w > 700;
    scale = textScale();
    SIDE = SIDE_ROOM * scale;
    row = wide ? 5.6 : 5;
    const perShore = Math.max(1, Math.floor((w - SIDE * 2) / ((wide ? 112 : 84) * scale)));
    const count = lifts.length === 1 ? 1 : 2 * Math.max(1, Math.ceil(lifts.length / perShore / 2));
    const runs = partition(bays, bay => reach(bay.lift), count);
    for (const run of runs) {
      const total = run.reduce((sum, bay) => sum + reach(bay.lift), 0);
      for (const bay of run) bay.w = (reach(bay.lift) / total) * (w - SIDE * 2);
    }
    const names = Math.max(wide ? 62 : 56, ...bays.map(fitName)) + 4;
    const bank = cap * row + names;
    const channel = bank * 2 + SPINE * 2;
    shores = runs.map((run, i) => {
      const middle = count === 1 ? bank + SPINE : Math.floor(i / 2) * channel + bank + SPINE;
      const total = run.reduce((sum, bay) => sum + reach(bay.lift), 0);
      let x = SIDE;
      for (const bay of run) {
        bay.x = x;
        bay.w = (reach(bay.lift) / total) * (w - SIDE * 2);
        x += bay.w;
      }
      return { bays: run, up: i % 2 ? 1 : -1, base: i % 2 ? middle + SPINE / 2 : middle - SPINE / 2 };
    });
    const height = count === 1 ? bank + SPINE * 2 : channel * Math.ceil(shores.length / 2);
    const ratio = Math.min(3, devicePixelRatio || 1);
    size = { w, h: height };
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.height = `${height}px`;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineJoin = 'round';
    for (const { bays: run, base, up } of shores) {
      for (const { link, x, w: width } of run) {
        link.style.left = `${x}px`;
        link.style.width = `${width}px`;
        link.style.top = `${up < 0 ? base - bank : base}px`;
        link.style.height = `${bank}px`;
        link.classList.toggle('south', up > 0);
      }
    }
    theme = readTheme(el);
    painted = '';
    draw();
  }

  /** One staircase for a whole shore, with its corners rounded. */
  function trace(steps: Step[], { base, up }: Shore, closed: boolean) {
    const points: [number, number][] = [[steps[0]!.x0, base]];
    for (const { x0, x1, h: high } of steps) points.push([x0, base + up * high], [x1, base + up * high]);
    points.push([steps.at(-1)!.x1, base]);
    const clean = points.filter(([x, y], i) => i === 0 || Math.abs(x - points[i - 1]![0]) + Math.abs(y - points[i - 1]![1]) > 0.01);
    ctx.beginPath();
    ctx.moveTo(...clean[0]!);
    for (let i = 1; i < clean.length; i++) {
      const [x, y] = clean[i]!;
      const next = clean[i + 1];
      if (!next) { ctx.lineTo(x, y); break; }
      const [px, py] = clean[i - 1]!;
      const radius = Math.min(6, Math.hypot(x - px, y - py) / 2, Math.hypot(next[0] - x, next[1] - y) / 2);
      ctx.arcTo(x, y, next[0], next[1], radius);
    }
    if (closed) ctx.closePath();
  }

  function draw() {
    if (!theme || size.w < 1) return;
    const frames = new Map<Bay, Frame>();
    let key = '';
    for (const bay of bays) {
      const retired = insights.liftState(bay.lift, book.coast, t) === 'retired';
      const frame = frameAt(bay.chart, engine, t, retired);
      frames.set(bay, frame);
      key += `${frame.edgeHeights}/${frame.tideHeights}/${frame.before}/${frame.retired}/${frame.seen};`;
    }
    if (key === painted) return;
    painted = key;
    const colours = theme;
    ctx.clearRect(0, 0, size.w, size.h);
    const reps = (bay: Bay, heights: number[], i: number) => (heights[i]! > 0 ? Math.min(bay.chart.grid.rows[heights[i]! - 1]!, cap) : 0);
    for (const shore of shores) {
      const { bays: run, base, up } = shore;
      const steps = (pick: (frame: Frame) => number[]): Step[] => run.flatMap(bay => {
        const heights = pick(frames.get(bay)!);
        const column = bay.w / heights.length;
        return heights.map((_, i) => ({ x0: bay.x + i * column, x1: bay.x + (i + 1) * column, h: reps(bay, heights, i) * row }));
      });
      const mark = steps(f => f.edgeHeights);
      trace(mark, shore, true);
      ctx.fillStyle = colours.shore;
      ctx.fill();
      for (const bay of run) {
        if (!frames.get(bay)!.retired) continue;
        ctx.save();
        ctx.clip();
        ctx.beginPath();
        ctx.rect(bay.x, 0, bay.w, size.h);
        ctx.clip();
        ctx.fillStyle = colours.retired;
        const top = up < 0 ? base - cap * row : base;
        ctx.fillRect(bay.x, top, bay.w, cap * row);
        ctx.beginPath();
        for (let x = bay.x - cap * row; x < bay.x + bay.w; x += 6) {
          ctx.moveTo(x, top + cap * row);
          ctx.lineTo(x + cap * row, top);
        }
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = colours.ink;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.restore();
        trace(mark, shore, true);
      }

      const tide = steps(f => f.tideHeights);
      if (tide.some(s => s.h > 0)) {
        trace(tide, shore, true);
        ctx.fillStyle = colours.deep;
        ctx.fill();
        ctx.save();
        ctx.clip();
        trace(tide, shore, false);
        // Bands that follow the shore and pale towards open water, the widest first.
        colours.waters.map((colour, i) => [colour, (i + 1) * 7.5] as const).reverse().forEach(([colour, width]) => {
          ctx.strokeStyle = colour;
          ctx.lineWidth = width;
          ctx.stroke();
        });
        ctx.strokeStyle = colours.coast;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }

      ctx.beginPath();
      for (const bay of run) {
        const column = bay.w / bay.lift.weights.length;
        const r = Math.min(1.5, column * 0.3);
        for (const spot of bay.spots) {
          if (spot.t > t) continue;
          const x = bay.x + (spot.x + 0.5) * column;
          const y = base + up * (spot.reps - 0.5) * row;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
      }
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = colours.ink;
      ctx.fill();
      ctx.globalAlpha = 1;

      // Ground first reached on a lift's latest day, while that day is recent.
      for (const bay of run) {
        const { before, edgeHeights } = frames.get(bay)!;
        if (!before) continue;
        const column = bay.w / edgeHeights.length;
        ctx.fillStyle = colours.accent;
        edgeHeights.forEach((_, i) => {
          const [low, high] = [reps(bay, before, i) * row, reps(bay, edgeHeights, i) * row];
          if (high > low) ctx.fillRect(bay.x + i * column, up < 0 ? base - high : base + low, column, high - low);
        });
      }

      if (mark.some(s => s.h > 0)) {
        trace(mark, shore, false);
        ctx.strokeStyle = colours.ink;
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
      spine(run, base, up, colours);
      sides(base, up, colours);
    }
  }

  function spine(run: Bay[], base: number, up: number, colours: MapTheme) {
    const y = up < 0 ? base : base - SPINE;
    for (const bay of run) {
      const column = bay.w / bay.lift.weights.length;
      ctx.fillStyle = colours.paper;
      ctx.fillRect(bay.x, y, bay.w, SPINE);
      ctx.fillStyle = colours.ink;
      for (let i = 0; i < bay.lift.weights.length; i += 2) ctx.fillRect(bay.x + i * column, y, column, SPINE);
      ctx.strokeStyle = colours.ink;
      ctx.lineWidth = 1;
      ctx.strokeRect(bay.x, y, bay.w, SPINE);
    }
    ctx.setLineDash([1.5, 4]);
    ctx.beginPath();
    for (const bay of run.slice(1)) {
      ctx.moveTo(bay.x, base);
      ctx.lineTo(bay.x, base + up * (cap * row + 40));
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Reps, counted outwards from the middle of the channel. */
  function sides(base: number, up: number, colours: MapTheme) {
    ctx.fillStyle = colours.ink;
    ctx.font = numerals(colours, scale);
    ctx.textBaseline = 'middle';
    const labels = [5, 10, 15, 20, 25].filter(n => n <= cap && !(over && cap - n < 3 * scale) && (scale < 1.6 || n % 10 === 0));
    for (const n of [...labels, ...(over ? [cap] : [])]) {
      const y = base + up * (n - 0.5) * row;
      const text = over && n === cap ? `${n}+` : String(n);
      ctx.textAlign = 'right';
      ctx.fillText(text, SIDE - 4, y);
      ctx.textAlign = 'left';
      ctx.fillText(text, size.w - SIDE + 4, y);
    }
  }

  const watcher = new ResizeObserver(() => { if (el.clientWidth !== size.w || textScale() !== scale) layout(); });
  watcher.observe(el);
  watcher.observe(probe);
  // The page changes its colours without building this again.
  const repaint = new MutationObserver(() => { theme = readTheme(el); painted = ''; draw(); });
  repaint.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  // Text on a canvas does not wait for its face, so the face is asked for and the numbers are drawn again.
  // The names are measured again too.
  void document.fonts?.load(numerals(readTheme(el), 1)).then(() => document.fonts.ready).then(() => { if (size.w > 0) layout(); }, () => {});

  return {
    el,
    show(next) {
      t = next;
      if (size.w < 1) layout();
      else draw();
    },
    destroy() {
      watcher.disconnect();
      repaint.disconnect();
    },
  };
}
