import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { createMap, describeMap, legend } from './adapters/map';
import type { Book } from './book';
import { h, swap } from './dom';
import { date } from './format';
import { reducedMotion } from './prefs';
import type { Corner, Lift, MapView, Units } from '../types';

/** `dated`: the map belongs to a day that has passed, so the key gives the day its recent sets run up to. */
export interface Scene { lift: Lift; t: number; units: Units; selected: Corner | null; dated?: boolean }
/** How the map draws its counts at its present size. */
export type Counts = 'numbers' | 'dots' | undefined;

/** The large map of one lift. */
export interface Chart {
  canvas: HTMLCanvasElement;
  readonly counts: Counts;
  /** Calls back when a zoom or a turn of the phone changes how counts are drawn. */
  onCounts(act: () => void): void;
  update(scene: Scene): void;
  /** Runs map time forward. Resolves when done or stopped. */
  replay(from: number, to: number, ms: number, onTick: (t: number) => void): Promise<void>;
  destroy(): void;
}

const isRetired = (book: Book, lift: Lift, t: number) => insights.liftState(lift, book.coast, t) === 'retired';

export function createChart(book: Book, onPick: ((spot: Corner | null) => void) | null, steps = false): Chart {
  // The label is written when the map comes to rest, not on every frame of a replay.
  const canvas = h('canvas', { class: 'map', role: 'img' });
  let view: MapView | null = null;
  let scene: Scene | null = null;

  const mark = (lift: Lift, t: number) => {
    const state = isRetired(book, lift, t) ? 'retired' : '';
    if (canvas.dataset.state !== state) canvas.dataset.state = state;
  };
  // Only the page of a lift has buttons for the same thing. Elsewhere the map is a picture, and its lift is a link beside it.
  if (!steps) canvas.tabIndex = -1;
  if (onPick) canvas.addEventListener('click', event => onPick(view?.cellAt(event.clientX, event.clientY) ?? null));

  return {
    canvas,
    get counts() { return canvas.dataset.counts as Counts; },
    onCounts: act => canvas.addEventListener('countstyle', act),
    update(next) {
      scene = next;
      const { lift, t, units, selected } = next;
      mark(lift, t);
      view ??= createMap(canvas, engine);
      view.update(lift, { units, t, selected, showMarks: true, showTidelines: true, compact: false, reducedMotion: reducedMotion() });
      canvas.setAttribute('aria-label', describeMap(lift, engine, { t, units, retired: isRetired(book, lift, t) })
        + (steps ? ' The weight and rep buttons read any spot, and the map can be read as a table.' : ''));
    },
    async replay(from, to, ms, onTick) {
      await view?.replay(from, to, ms, t => {
        if (scene) mark(scene.lift, t);
        onTick(t);
      });
    },
    destroy() { view?.destroy(); },
  };
}

/** What the short key beside the map leaves out, and only what that map shows at that moment. */
export function legendOf(book: Book, { lift, t, units }: Scene, counts: Counts): HTMLElement {
  const items = legend(lift, engine, { t, units, retired: isRetired(book, lift, t), counts: counts ?? 'numbers' }).filter(({ kind }) => kind === 'dashes' || kind === 'text' || kind === 'note');
  return h('ul', { class: 'key' }, items.map(item => h('li', { class: `key-${item.kind}${item.kind === 'text' && counts === 'dots' ? ' ringed' : ''}`, 'data-colour': item.colour },
    h('span', { class: 'swatch', 'aria-hidden': 'true' }, item.kind === 'text' && counts !== 'dots' ? '7' : ''), h('span', {}, item.text))));
}
export function updateLegend(el: HTMLElement, book: Book, scene: Scene, counts: Counts): void {
  const next = legendOf(book, scene, counts);
  if (next.textContent !== el.textContent) swap(el, [...next.childNodes]);
}

export type KeyColour = 'water' | 'shore' | 'land' | 'retired' | 'ink' | 'accent';
/** One line that explains the colours, for next to a map. The heavy line is explained first, in plain words. */
export function shortKey(items: { colour: KeyColour | 'number' | 'dots'; text: string }[]): HTMLElement {
  return h('ul', { class: 'key key-row' }, items.map(({ colour, text }) => h('li', { class: `key-${colour === 'number' || colour === 'dots' ? colour : colour === 'ink' ? 'line' : 'fill'}`, 'data-colour': `--map-${colour === 'number' || colour === 'dots' ? 'ink' : colour}` },
    h('span', { class: 'swatch', 'aria-hidden': 'true' }, colour === 'number' ? '7' : ''), h('span', {}, text))));
}
export function shortKeyOf(book: Book, { lift, t, units, dated }: Scene, counts: Counts, every = false): HTMLElement {
  const items = legend(lift, engine, { t, units, retired: isRetired(book, lift, t), counts: counts ?? 'numbers' });
  const shown = new Set(items.map(item => item.colour));
  const days = insights.tideWindow(lift, t);
  const all: { colour: KeyColour; text: string }[] = [
    { colour: 'ink', text: 'Inside the line: every weight and rep count matched or beaten' },
    { colour: 'water', text: dated ? `Matched in the ${days} days to ${date(t)}` : `Matched in the last ${days} days` },
    { colour: 'shore', text: 'Reached before, not lately' },
    { colour: 'retired', text: 'Retired lift' },
    { colour: 'land', text: 'Never done' },
    { colour: 'accent', text: 'New ground' },
  ];
  const found = all.filter(({ colour }) => (every ? colour !== 'retired' : shown.has(`--map-${colour}`)));
  const ringed = every || items.some(item => item.kind === 'text') ? ', ringed on the latest day' : '';
  const sets = counts === 'dots' ? { colour: 'dots' as const, text: `Sets logged, larger for more${ringed}` } : { colour: 'number' as const, text: 'Sets logged there' };
  return shortKey([...found, ...(every || shown.has('--map-ink') ? [sets] : [])]);
}
export function updateShortKey(el: HTMLElement, book: Book, scene: Scene, counts: Counts): void {
  const next = shortKeyOf(book, scene, counts);
  if (next.textContent !== el.textContent) swap(el, [...next.childNodes]);
}

/** Small maps, drawn only while they are near the window. */
export class SmallMaps {
  private readonly entries = new Map<Element, { lift: Lift; view: MapView | null; near: boolean }>();
  private t: number;
  private turn = 0;
  private readonly watcher = new IntersectionObserver(seen => {
    for (const { target, isIntersecting } of seen) {
      const entry = this.entries.get(target)!;
      entry.near = isIntersecting;
      if (isIntersecting) this.draw(target as HTMLCanvasElement);
    }
  }, { rootMargin: '160px' });

  constructor(private readonly book: Book, private readonly units: Units, t: number) {
    this.t = t;
  }
  add(lift: Lift): HTMLCanvasElement {
    const canvas = h('canvas', { class: 'small-map', 'aria-hidden': 'true' });
    this.entries.set(canvas, { lift, view: null, near: false });
    this.watcher.observe(canvas);
    return canvas;
  }
  /** While the timeline runs, half the maps are drawn on each frame, so a slow phone keeps up. */
  show(t: number, resting = true): void {
    this.t = t;
    this.turn ^= 1;
    let n = 0;
    for (const [canvas, { near }] of this.entries) if (near && (resting || n++ % 2 === this.turn)) this.draw(canvas as HTMLCanvasElement);
  }
  private draw(canvas: HTMLCanvasElement): void {
    const entry = this.entries.get(canvas)!;
    canvas.dataset.state = insights.liftState(entry.lift, this.book.coast, this.t);
    entry.view ??= createMap(canvas, engine);
    entry.view.update(entry.lift, { units: this.units, t: this.t, selected: null, showMarks: true, showTidelines: false, compact: true, reducedMotion: reducedMotion() });
  }
  destroy(): void {
    this.watcher.disconnect();
    for (const { view } of this.entries.values()) view?.destroy();
  }
}
