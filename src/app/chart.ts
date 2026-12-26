import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { createMap, describeMap, legend, shownOn } from './adapters/map';
import type { Book } from './book';
import { h, swap } from './dom';
import { date, setText } from './format';
import { reducedMotion } from './prefs';
import type { Corner, Lift, MapView, Units } from '../types';
import { busiestSpot, exampleOf } from './words';

/**
 * `session`: the map stands under the words of one session and has no summary, so its key also explains the line and the blue.
 * 'dated' when that day has passed, so that the key gives the day its recent sets run up to.
 */
export interface Scene { lift: Lift; t: number; units: Units; selected: Corner | null; session?: 'dated' | 'recent' }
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

const DAY_MS = 86_400_000;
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

/** What the short key under the map leaves out, and only what that map shows at that moment. */
export function legendOf(book: Book, { lift, t, units }: Scene, counts: Counts): HTMLElement {
  const items = legend(lift, engine, { t, units, retired: isRetired(book, lift, t), counts: counts ?? 'numbers' }).filter(({ kind }) => kind === 'note');
  return h('ul', { class: 'key' }, items.map(item => h('li', { class: 'key-note' }, item.text)));
}
export function updateLegend(el: HTMLElement, book: Book, scene: Scene, counts: Counts): void {
  const next = legendOf(book, scene, counts);
  if (next.textContent !== el.textContent) swap(el, [...next.childNodes]);
}

export interface KeyItem {
  /** How the swatch is drawn. `corner` is a covered square with a set in its top right corner. `text` and `ring` are how a map marks its latest day. `number` shows `count` itself. */
  kind: 'fill' | 'line' | 'dashes' | 'corner' | 'number' | 'dots' | 'dot' | 'text' | 'ring';
  colour: 'water' | 'shore' | 'land' | 'retired' | 'ink' | 'accent';
  text: string;
  count?: number;
  /** For `text`: a number that is underlined on this map. */
  sign?: number;
}
const keyLine = ({ kind, colour, text, count, sign }: KeyItem) => h('li', { class: `key-${kind}`, 'data-colour': `--map-${colour}` },
  h('span', { class: 'swatch', 'aria-hidden': count === undefined && 'true' }, count ?? sign), ' ', h('span', {}, text));
/** The colours and signs of a map in one or two rows, for next to it. */
export const shortKey = (items: KeyItem[]): HTMLElement => h('ul', { class: 'key key-row' }, items.map(keyLine));

/** The counts of the lift's latest day carry a line below them, or a ring. */
function latestDay(lift: Lift, t: number, counts: Counts, session: boolean): KeyItem {
  const [kind, sign] = counts === 'dots' ? ['ring', 'Ringed'] as const : ['text', 'Underlined'] as const;
  return { kind, colour: 'ink', sign: kind === 'text' ? busiestSpot(lift, t, true)?.sets : undefined, text: `${sign}: ${session ? 'this session' : `latest day, ${date(lift.marks.findLast(m => m.t <= t)!.t)}`}` };
}

/** What the two lines above the map do not say: the other colours, one example of the rule and one real count. Only what is true at `t`. */
export function keyItems(book: Book, { lift, t, units, session }: Scene, counts: Counts): KeyItem[] {
  const shown = shownOn(lift, engine, { t, retired: isRetired(book, lift, t) });
  const example = exampleOf(lift, t, units);
  const busiest = busiestSpot(lift, t);
  const ground: KeyItem | false = shown.ground && { kind: 'fill', colour: 'accent', text: 'New ground' };
  const lately = `the ${session === 'dated' ? '' : 'last '}${insights.tideWindow(lift, t)} days${session === 'dated' ? ` to ${date(t)}` : ''}`;
  const all: (KeyItem | false | null | undefined)[] = [
    session && ground,
    session && shown.water && { kind: 'fill', colour: 'water', text: `Lately, ${lately}` },
    session && busiest && { kind: 'line', colour: 'ink', text: 'Best so far' },
    shown.shore && { kind: 'fill', colour: 'shore', text: 'Before, not lately' },
    shown.retired && { kind: 'fill', colour: 'retired', text: 'Done before it was retired' },
    { kind: 'fill', colour: 'land', text: 'Never done' },
    example && { kind: 'corner', colour: example.recent ? 'water' : shown.retired ? 'retired' : 'shore', text: example.text },
    shown.lines.length > 0 && { kind: 'dashes', colour: 'ink', text: shown.lines.length > 1 ? `Best at each year end${shown.since === null ? '' : ` since ${shown.since}`}` : `Best at the ${shown.lines[0]!.toLowerCase()}` },
    busiest && (counts === 'dots' ? { kind: 'dots', colour: 'ink', text: 'Sets logged, bigger dot for more' }
      : { kind: 'number', colour: 'ink', count: busiest.sets, text: `${busiest.sets === 1 ? 'set' : 'sets'} logged at ${setText(busiest.set, units)}` }),
    shown.water && latestDay(lift, t, counts, session !== undefined),
    !session && ground,
  ];
  return all.filter((item): item is KeyItem => Boolean(item));
}
export const shortKeyOf = (book: Book, scene: Scene, counts: Counts): HTMLElement => shortKey(keyItems(book, scene, counts));

const widthOf = ({ text, count, sign }: KeyItem) => `${count ?? sign ?? ''}${text}`.length;
/** The key at its fullest: every item that comes up while this lift's timeline runs, each with its longest words. */
export function fullestKey(book: Book, scene: Scene, counts: Counts): HTMLElement {
  const { lift } = scene;
  const end = scene.t;
  const times = [end, ...lift.events.flatMap(({ t }) => [t, t + insights.tideWindow(lift, t) * DAY_MS])].filter(t => t <= end);
  const longest = new Map<string, KeyItem>();
  for (const t of times) {
    for (const item of keyItems(book, { ...scene, t }, counts)) {
      const place = item.kind !== 'fill' ? item.kind : item.colour === 'retired' ? 'shore' : item.colour;
      const before = longest.get(place);
      if (!before || widthOf(item) > widthOf(before)) longest.set(place, item);
    }
  }
  return shortKey([...longest.values()]);
}
/** Keeps the room of a key at its fullest, so that nothing around it moves in a replay. Call what it returns when the words of the key change size. */
export function keepRoom(key: HTMLElement, fullest: () => HTMLElement): () => void {
  let measured = '';
  function measure() {
    if (key.clientWidth === 0) return;
    const now = [...key.childNodes];
    key.style.removeProperty('--key-room');
    swap(key, [...fullest().childNodes]);
    const room = key.getBoundingClientRect().height;
    swap(key, now);
    key.style.setProperty('--key-room', `${room}px`);
  }
  new ResizeObserver(() => {
    const size = `${key.clientWidth}/${getComputedStyle(key).fontSize}`;
    if (size === measured) return;
    measured = size;
    measure();
  }).observe(key);
  void document.fonts?.ready.then(measure);
  return measure;
}
/** The same words can stand beside another colour, as when a lift is retired, so the whole key is compared. */
export function updateShortKey(el: HTMLElement, book: Book, scene: Scene, counts: Counts): void {
  const next = shortKeyOf(book, scene, counts);
  if (next.innerHTML !== el.innerHTML) swap(el, [...next.childNodes]);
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
