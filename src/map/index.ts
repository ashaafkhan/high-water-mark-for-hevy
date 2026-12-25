// Map renderer. Reads colours from the --map-* variables in theme.css.
//
// Picking: listen for `click` on the canvas and call view.cellAt(e.clientX, e.clientY). Taps, touch drags and arrow keys all end in a click.
// Counts: data-counts on the canvas says how they are drawn now, "numbers" or "dots", and is absent when there are none.
// A `countstyle` event on the canvas follows each change, for example after a zoom or a turn of the phone. Pass the value to legend().
// Retired lifts: set data-state="retired" on the canvas (from insights.liftState) before update.
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/newsreader/latin-500-italic.css';
import './theme.css';
import type { CreateMap, Lift, MapOptions } from '../types';
import { buildChart, compactKey, frameAt, frameKey, type Chart, type Frame } from './frame';
import { attachGestures } from './gestures';
import { cellOfCorner, centreOf, cornerOfCell, hitTest, HOME, makeLayout, reveal, showsFigures, zoomAt, type Cell, type Layout, type Viewport } from './geometry';
import { paint, type Crosshair, type WordSpots } from './paint';
import { figures, lettering, readTheme, type Theme } from './theme';

export { describeCell, describeMap, legend, shownOn } from './describe';

const MAX_RATIO = 4;
/** Near the border still counts, so the outer cells are as easy to hit as the rest. */
const SLOP = 10;

interface Replay { t: number; stop: () => void }

export const createMap: CreateMap = (canvas, engine) => {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  let options: MapOptions | null = null;
  let chart: Chart | null = null;
  let layout: Layout | null = null;
  let theme: Theme | null = null;
  let view: Viewport = HOME;
  let crosshair: Crosshair | null = null;
  let t = 0;
  let size = { w: 0, h: 0, ratio: 1 };
  let painted = '';
  let bordered = '';
  let dirty = true;
  let queued = 0;
  let replaying: Replay | null = null;
  let destroyed = false;
  /** Where the names of the grounds stand, so that they do not hop from one frame to the next. */
  const words: WordSpots = new Map();

  function measure(entry?: ResizeObserverEntry): void {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const exact = entry?.devicePixelContentBoxSize?.[0];
    const asked = Math.min(MAX_RATIO, window.devicePixelRatio || 1);
    // The exact size avoids blur at fractional ratios. Some emulated screens report it at the wrong scale, so check it first.
    const useExact = exact && Math.abs(exact.inlineSize - w * asked) < 2 && Math.abs(exact.blockSize - h * asked) < 2;
    const pw = useExact ? exact.inlineSize : Math.round(w * asked);
    const ph = useExact ? exact.blockSize : Math.round(h * asked);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      dirty = true;
    }
    const ratio = w > 0 ? pw / w : 1;
    if (w !== size.w || h !== size.h || ratio !== size.ratio) {
      dirty = true;
      words.clear();
    }
    size = { w, h, ratio };
  }

  function relayout(): void {
    if (!chart || !options) return;
    layout = makeLayout(size.w, size.h, chart.grid, options.compact, view);
    view = layout.view;
  }

  /** Paints the frame at map time `at` now. Skips the work when nothing visible would change. */
  function draw(at = t): Frame | null {
    if (!chart || !options || destroyed) return null;
    t = at;
    const frame = frameAt(chart, engine, at, canvas.dataset.state === 'retired');
    const key = options.compact ? compactKey(frame) : frameKey(frame);
    // What the border of a small map depends on beyond its lift and size.
    const border = `${Math.max(...frame.edgeHeights)}/${frame.retired}`;
    if (!dirty && key === painted) return frame;
    if (size.w < 1 || size.h < 1) return frame;
    theme ??= readTheme(canvas);
    relayout();
    paint(ctx, { chart, frame, layout: layout!, options: { ...options, t: at }, engine, theme, crosshair, words, ratio: size.ratio, insideOnly: options.compact && !dirty && border === bordered });
    const counts = options.compact || !options.showMarks || frame.seen === 0 ? undefined : showsFigures(layout!) ? 'numbers' : 'dots';
    if (counts !== canvas.dataset.counts) {
      if (counts) canvas.dataset.counts = counts;
      else delete canvas.dataset.counts;
      canvas.dispatchEvent(new Event('countstyle'));
    }
    painted = key;
    bordered = border;
    dirty = false;
    return frame;
  }

  /** Several changes before the next screen refresh become one paint. */
  function redraw(): void {
    dirty = true;
    if (queued || destroyed) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      draw();
    });
  }

  function setView(next: Viewport): void {
    view = next;
    relayout();
    redraw();
  }

  function cellUnder(clientX: number, clientY: number): Cell | null {
    if (!layout || !chart) return null;
    const box = canvas.getBoundingClientRect();
    // A map inside a scaled element reports a box that differs from its own size.
    const k = box.width > 0 ? size.w / box.width : 1;
    return hitTest(layout, chart.grid, (clientX - box.left - canvas.clientLeft) * k, (clientY - box.top - canvas.clientTop) * k, SLOP);
  }

  function setCrosshair(next: Crosshair | null): void {
    if (next?.cell.col === crosshair?.cell.col && next?.cell.row === crosshair?.cell.row && next?.touch === crosshair?.touch) return;
    crosshair = next;
    redraw();
  }

  const detach = attachGestures(canvas, {
    active: () => options !== null && !options.compact && chart !== null,
    zoom: () => view.zoom,
    maxZoom: () => layout?.maxZoom ?? 1,
    point(at, touch) {
      const cell = at && cellUnder(at.x, at.y);
      // A finger that slips past the border keeps the last cell instead of losing it.
      if (at && !cell && touch && crosshair) return;
      setCrosshair(cell ? { cell, touch } : null);
    },
    zoomBy(factor, clientX, clientY) {
      if (!layout) return;
      const box = canvas.getBoundingClientRect();
      setView(zoomAt(layout, factor, clientX - box.left - canvas.clientLeft, clientY - box.top - canvas.clientTop));
    },
    panBy(dx, dy) {
      setView({ ...view, panX: view.panX + dx, panY: view.panY - dy });
    },
    home: () => setView(HOME),
    step(dx, dy) {
      if (!chart || !options || !layout || chart.grid.cols.length === 0) return null;
      const { grid } = chart;
      const last = { col: grid.cols.length - 1, row: grid.rows.length - 1 };
      const from = options.selected && cellOfCorner(grid, options.selected);
      const best = engine.edgeAt(chart.lift, t).at(-1);
      const cell = from
        ? { col: Math.min(last.col, Math.max(0, from.col + dx)), row: Math.min(last.row, Math.max(0, from.row + dy)) }
        : best ? cellOfCorner(grid, best) : { col: 0, row: 0 };
      setView(reveal(layout, cell));
      const { x, y } = centreOf(layout, cell);
      const box = canvas.getBoundingClientRect();
      const k = size.w > 0 ? box.width / size.w : 1;
      return { x: box.left + (x + canvas.clientLeft) * k, y: box.top + (y + canvas.clientTop) * k };
    },
  });

  const retheme = () => {
    theme = null;
    redraw();
  };
  const watchSize = new ResizeObserver(entries => {
    measure(entries.at(-1));
    draw();
  });
  try {
    watchSize.observe(canvas, { box: 'device-pixel-content-box' });
  } catch {
    watchSize.observe(canvas);
  }
  const watchRoot = new MutationObserver(retheme);
  watchRoot.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  const watchState = new MutationObserver(redraw);
  watchState.observe(canvas, { attributes: true, attributeFilter: ['data-state'] });
  const night = window.matchMedia('(prefers-color-scheme: dark)');
  night.addEventListener('change', retheme);
  measure();

  // Canvas text does not wait for web fonts, so ask for them and paint again.
  const faces = readTheme(canvas);
  void Promise.all([figures(faces, 14), figures(faces, 14, 700), lettering(faces, 14)].map(font => document.fonts.load(font)))
    .then(() => {
      // The names were measured in another face.
      words.clear();
      redraw();
    }, () => undefined);

  return {
    update(lift: Lift, next: MapOptions) {
      const newLift = lift !== chart?.lift;
      // The app may call update from onTick with the time just painted. That is not an interruption.
      if (replaying && (newLift || next.t !== replaying.t)) replaying.stop();
      if (newLift) {
        if (lift.key !== chart?.lift.key) {
          view = HOME;
          words.clear();
        }
        crosshair = null;
        chart = buildChart(lift, engine);
      }
      const before = options;
      options = { ...next };
      if (options.compact) {
        view = HOME;
        crosshair = null;
      }
      if (!before || before.compact !== options.compact) {
        measure();
        canvas.style.touchAction = options.compact ? '' : view.zoom > 1 ? 'none' : 'pan-y';
        if (!options.compact && !canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
      }
      const changed = (Object.keys(options) as (keyof MapOptions)[])
        .some(key => key !== 't' && key !== 'reducedMotion' && (key === 'selected'
          ? before?.selected?.kg !== next.selected?.kg || before?.selected?.reps !== next.selected?.reps
          : before?.[key] !== next[key]));
      if (newLift || changed) dirty = true;
      draw(next.t);
    },

    replay(fromT, toT, ms, onTick) {
      replaying?.stop();
      if (!options || destroyed) return Promise.resolve();
      return new Promise(resolve => {
        let raf = 0;
        let started: number | null = null;
        const run: Replay = {
          t: fromT,
          stop() {
            cancelAnimationFrame(raf);
            if (replaying === run) replaying = null;
            resolve();
          },
        };
        replaying = run;
        const show = (at: number) => {
          run.t = at;
          draw(at);
          onTick(at);
        };
        const step = (now: number) => {
          started ??= now;
          const share = Math.min(1, Math.max(0, (now - started) / ms));
          show(share === 1 ? toT : Math.round(fromT + (toT - fromT) * share));
          if (replaying !== run) return;
          if (share === 1) run.stop();
          else raf = requestAnimationFrame(step);
        };
        if (options!.reducedMotion || !(ms > 0)) {
          show(toT);
          run.stop();
          return;
        }
        show(fromT);
        if (replaying === run) raf = requestAnimationFrame(step);
      });
    },

    cellAt(clientX, clientY) {
      const cell = cellUnder(clientX, clientY);
      return cell && chart ? cornerOfCell(chart.grid, cell) : null;
    },

    resize() {
      measure();
      theme = null;
      dirty = true;
      draw();
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      replaying?.stop();
      cancelAnimationFrame(queued);
      detach();
      watchSize.disconnect();
      watchRoot.disconnect();
      watchState.disconnect();
      night.removeEventListener('change', retheme);
    },
  };
};
