// The line under the name of a lift: what was done last time, with a link to that session.
import type { Book } from './book';
import { h, swap } from './dom';
import { lastTime, lastTimeWords } from './last-time';
import type { Lift, Units } from '../types';

export interface LastLine {
  el: HTMLElement;
  /** `resting` is false in a replay. */
  show(t: number, resting: boolean): void;
  destroy(): void;
}

/** How long a day has to stay before a line longer than its room is shown whole. */
const SETTLED_MS = 300;

/**
 * The line keeps the room it needs at the end of the timeline, also while it is empty. An older day can need more.
 * While the days run past, such a line is cut, so that the map below stays where it is. It is whole again once a day stays.
 */
export function createLastLine(book: Book, lift: Lift, units: Units): LastLine {
  const el = h('p', { class: 'last-time' });
  let shown: string | null = null;
  let settled: ReturnType<typeof setTimeout> | undefined;

  function reserve() {
    if (el.clientWidth === 0) return;
    const probe = h('span', { class: 'last-time-probe', 'aria-hidden': 'true' }, lastTimeWords(lift, lastTime(lift, book.now)!, units).text);
    el.append(probe);
    const room = probe.getBoundingClientRect().height;
    probe.remove();
    el.style.minHeight = `${room}px`;
    el.style.setProperty('--lines', String(Math.max(1, Math.round(room / parseFloat(getComputedStyle(el).lineHeight)))));
  }
  // Larger text makes the line taller, which the observer sees too.
  let measured = '';
  new ResizeObserver(() => {
    const size = `${el.clientWidth}/${getComputedStyle(el).fontSize}`;
    if (size === measured) return;
    measured = size;
    reserve();
  }).observe(el);
  void document.fonts?.ready.then(reserve);

  return {
    el,
    show(t, resting) {
      const last = lastTime(lift, t);
      const id = last?.workoutId ?? '';
      if (id !== shown) {
        if (shown !== null) el.classList.add('moving');
        shown = id;
        const words = last && lastTimeWords(lift, last, units);
        swap(el, last && words && [h('a', { href: book.sessionHref(last.workoutId) }, words.link), `: ${words.sets}`]);
      }
      clearTimeout(settled);
      if (resting) settled = setTimeout(() => el.classList.remove('moving'), SETTLED_MS);
    },
    destroy() { clearTimeout(settled); },
  };
}
