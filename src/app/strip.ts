import type { Break, TidePoint } from './adapters/insights';
import { button, h, icon, svg, swap } from './dom';
import { date, dayOf, endOfDay, plural } from './format';
import { ticks } from './words';

const W = 1000;
const H = 100;

export interface StripOptions {
  points: TidePoint[];
  from: number;
  to: number;
  breaks: Break[];
  /** What the tide in the strip belongs to, for people who cannot see it. */
  subject: string;
  onSeek(t: number): void;
  onPlay(): void;
  onBreak(b: Break): void;
}
export interface Strip {
  el: HTMLElement;
  set(t: number, caption: string, away: boolean): void;
  playing(on: boolean): void;
  /** What the strip says now, for reading out. */
  readonly text: string;
  destroy(): void;
}

/** Steps, not slopes: the tide holds its level until the next sample. */
function area(points: TidePoint[], value: (p: TidePoint) => number, x: (t: number) => number, y: (v: number) => number, closed: boolean): string {
  let d = '';
  for (const [i, p] of points.entries()) {
    const py = y(value(p)).toFixed(1);
    d += i === 0 ? `M0 ${py}` : `H${x(p.t).toFixed(1)}V${py}`;
  }
  return `${d}H${W}${closed ? `V${H}H0Z` : ''}`;
}

/** The timeline: the tide of the whole history, with a date to drag, play, and breaks to tap. */
export function createStrip({ points, from, to, breaks, subject, onSeek, onPlay, onBreak }: StripOptions): Strip {
  const firstDay = dayOf(from);
  const days = Math.max(1, dayOf(to) - firstDay);
  const highest = Math.max(1, ...points.map(p => p.reached)) * 1.04;
  const share = (t: number) => Math.min(1, Math.max(0, (dayOf(t) - firstDay) / days));
  const x = (t: number) => Math.min(1, Math.max(0, (t - from) / (to - from))) * W;
  const y = (v: number) => H - (v / highest) * H;

  const picture = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', class: 'tl-sea' },
    svg('path', { class: 'tl-shore', d: area(points, p => p.reached, x, y, true) }),
    svg('path', { class: 'tl-tide', d: area(points, p => p.covered, x, y, true) }),
    svg('path', { class: 'tl-mark', d: area(points, p => p.reached, x, y, false) }));

  const range = h('input', { type: 'range', min: 0, max: days, step: 1, 'aria-label': `Date on the timeline of ${subject}` });
  range.addEventListener('input', () => onSeek(endOfDay(from, range.valueAsNumber)));

  const ahead = h('div', { class: 'tl-ahead' });
  const hand = h('div', { class: 'tl-hand' });
  const at = (el: HTMLElement, left: number) => { el.style.left = `${left * 100}%`; return el; };

  const labels = ticks(from, to);
  const scale = h('div', { class: 'tl-scale', 'aria-hidden': 'true' },
    labels.length > 0
      ? labels.filter(k => share(k.t) < 0.97).map(k => at(h('span', { class: 'tl-tick' }, k.label), share(k.t)))
      : [at(h('span', {}, date(from)), 0), h('span', { class: 'tl-end' }, date(to))]);

  const buttons = breaks.filter(b => !b.ongoing && dayOf(b.to) > firstDay).map(b => {
    const width = share(b.to) - share(b.from);
    const el = button([h('span', { class: 'tl-days' }, `${b.days} d`), at(h('span', { class: 'tl-bar' }), 0)], () => onBreak(b), {
      class: 'tl-break',
      'aria-label': `${b.days} d. Show the break of ${plural(b.days, 'day')} from ${date(b.from)} to ${date(b.to)}`,
    });
    at(el, share(b.from) + width / 2);
    return { b, el, width, middle: share(b.from) + width / 2 };
  });

  const line = h('div', { class: 'tl' }, picture, ahead, hand, range, buttons.map(b => b.el), scale);

  /** Labels never overlap: longer breaks win. The rest stay in the list of breaks on the page. */
  function placeBreaks() {
    const width = line.clientWidth;
    const taken: number[] = [];
    for (const { el, middle, width: share } of [...buttons].sort((p, q) => q.b.days - p.b.days)) {
      const px = middle * width;
      const free = taken.every(other => Math.abs(other - px) >= 46);
      el.hidden = !free;
      if (free) taken.push(px);
      (el.querySelector('.tl-bar') as HTMLElement).style.width = `${Math.max(3, share * width)}px`;
      el.style.setProperty('--nudge', `${Math.max(0, 22 - px) - Math.max(0, px + 22 - width)}px`);
    }
  }
  const watcher = new ResizeObserver(placeBreaks);
  watcher.observe(line);

  const play = button(icon('play'), onPlay, { class: 'play', 'aria-label': 'Play the timeline' });
  const day = h('span', { class: 'strip-date' });
  const note = h('span', { class: 'strip-note' });
  const el = h('section', { class: 'strip', 'aria-label': 'Timeline' },
    h('div', { class: 'strip-head' }, play, h('div', { class: 'strip-text' }, day, note)), line);

  return {
    el,
    set(t, caption, away) {
      const n = Math.min(days, Math.max(0, dayOf(t) - firstDay));
      range.value = String(n);
      range.setAttribute('aria-valuetext', `${date(t)}. ${caption}`);
      const left = `${(n / days) * 100}%`;
      hand.style.left = left;
      ahead.style.left = left;
      day.textContent = date(t);
      note.textContent = caption;
      note.classList.toggle('away', away);
    },
    playing(on) {
      play.setAttribute('aria-label', on ? 'Pause the timeline' : 'Play the timeline');
      swap(play, icon(on ? 'pause' : 'play'));
    },
    get text() { return `${day.textContent}. ${note.textContent}.`; },
    destroy() { watcher.disconnect(); },
  };
}
