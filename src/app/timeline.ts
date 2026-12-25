import type { Book } from './book';
import type { Break } from './adapters/insights';
import { dayOf, endOfDay, isoDay, parseDay } from './format';
import { reducedMotion } from './prefs';
import { createStrip } from './strip';
import type { Lift } from '../types';

const DAY_MS = 86_400_000;
const DAYS_PER_SECOND = 48;
const BREAK_DAYS_PER_SECOND = 14;

type Run = (from: number, to: number, ms: number, onTick: (t: number) => void) => Promise<void>;

export interface TimelineOptions {
  book: Book;
  /** Null when the strip shows all lifts together. */
  lift: Lift | null;
  subject: string;
  /** Date from the address, if any. */
  on: string | undefined;
  /** Draws one moment. `resting` is false while playing or dragging fast. Returns what the strip says about it. */
  draw(t: number, resting: boolean): { caption: string; away: boolean };
  /** Lets the large map run its own animation. */
  run?: Run;
  remember(on: string | undefined): void;
  announce(text: string): void;
}
export interface Timeline {
  el: HTMLElement; readonly t: number; readonly playing: boolean;
  show(): void;
  stop(): void;
  /** Ends a replay on the last day instead of the day it had reached. */
  finish(): void;
  /** Takes `ms`, or as long as the history asks for. Resolves when the replay is over or was stopped. */
  playAll(ms?: number): Promise<void>;
  playBreak(b: Break): void;
  destroy(): void;
}

/** The moment an address asks for, kept inside the history. */
export function momentOf(book: Book, on: string | undefined): number {
  const asked = parseDay(on);
  return asked === null ? book.now : Math.min(book.now, Math.max(endOfDay(book.coast.firstT), asked));
}

export function createTimeline({ book, lift, subject, on, draw, run, remember, announce }: TimelineOptions): Timeline {
  const first = endOfDay(book.coast.firstT);
  let t = momentOf(book, on);
  let playing = false;
  let runId = 0;
  let frame = 0;

  const animate: Run = (from, to, ms, onTick) => new Promise(resolve => {
    const id = runId;
    let started: number | null = null;
    const step = (now: number) => {
      if (id !== runId) return resolve();
      started ??= now;
      const share = Math.min(1, (now - started) / ms);
      onTick(from + (to - from) * share);
      if (share === 1) resolve();
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  });
  /** Still pictures in place of motion. */
  const slides: Run = async (from, to, _ms, onTick) => {
    const id = runId;
    for (let i = 0; i <= 20; i++) {
      onTick(i === 20 ? to : endOfDay(from + ((to - from) * i) / 20));
      await new Promise(done => setTimeout(done, 700));
      if (id !== runId) return;
    }
  };

  function show(resting = !playing) {
    const { caption, away } = draw(t, resting);
    strip.set(t, caption, away);
    remember(dayOf(t) === dayOf(book.now) ? undefined : isoDay(t));
  }
  function setPlaying(next: boolean) {
    playing = next;
    strip.playing(next);
  }
  function halt() {
    runId++;
    cancelAnimationFrame(frame);
    setPlaying(false);
  }
  function stop() {
    if (!playing) return;
    halt();
    // The end of the day is never the map's own replay time, so this also ends its animation.
    t = Math.min(book.now, endOfDay(t));
    show();
    announce(strip.text);
  }
  function finish() {
    halt();
    t = book.now;
    show();
  }
  async function play(from: number, to: number, daysPerSecond: number, asked?: number) {
    stop();
    const id = ++runId;
    setPlaying(true);
    const days = (to - from) / DAY_MS;
    const ms = asked ?? Math.min(24_000, Math.max(2_500, (days / daysPerSecond) * 1000));
    await (reducedMotion() ? slides : run ?? animate)(from, to, ms, at => {
      if (id !== runId) return;
      t = at;
      show();
    });
    if (id === runId) {
      t = to;
      stop();
    }
  }
  function playBreak(b: Break) {
    void play(Math.max(first, endOfDay(b.from, -14)), Math.min(book.now, endOfDay(b.to, b.ongoing ? 0 : 21)), BREAK_DAYS_PER_SECOND);
  }

  function playAll(ms?: number) {
    const start = lift ? Math.max(first, endOfDay(lift.firstT, -7)) : first;
    return play(dayOf(t) >= dayOf(book.now) ? start : t, book.now, DAYS_PER_SECOND, ms);
  }
  const toggle = () => (playing ? stop() : void playAll());

  const strip = createStrip({
    points: book.tideLine(lift), from: first, to: book.now, breaks: book.breaks, subject,
    onSeek(next) {
      stop();
      t = Math.min(book.now, next);
      show();
    },
    onPlay: toggle,
    onBreak: playBreak,
  });

  return {
    el: strip.el,
    get t() { return t; },
    get playing() { return playing; },
    show: () => show(),
    stop,
    finish,
    playAll,
    playBreak,
    destroy() {
      runId++;
      cancelAnimationFrame(frame);
      strip.destroy();
    },
  };
}
