// The two lines above the map of one lift. They are its result and the first part of its key at once.
import type { Book } from './book';
import { h, swap } from './dom';
import { everySummary, summaryWords, type LiftNow, type SummaryWords } from './words';
import type { Lift, Units } from '../types';

export interface Summary {
  el: HTMLElement;
  show(t: number, now: LiftNow): void;
  /** Puts the answer to a tap in the place of the two lines, and with null the lines back. */
  answer(words: { title: string; text: string } | null): void;
}

type Line = SummaryWords['best'];
const swatch = () => h('span', { class: 'swatch', 'aria-hidden': 'true' });
const said = ({ label, text }: Line) => h('span', {}, label && [h('strong', {}, label), ' '], text);

function linesOf({ best, lately }: SummaryWords): HTMLElement[] {
  if (lately.colour === null) return [h('p', { class: 'plain-line' }, said(best))];
  return [
    h('p', { class: 'key-line', 'data-colour': '--map-ink' }, swatch(), said(best)),
    h('p', { class: 'key-fill', 'data-colour': `--map-${lately.colour}` }, swatch(), said(lately)),
  ];
}

/** `told`: a last-time line stands above it. */
export function createSummary(book: Book, lift: Lift, units: Units, told = false): Summary {
  const options = { typos: book.suspects(lift), unweighted: book.unweighted(lift), told };
  // It stays on the page while empty, because only a change inside it is read out.
  const answer = h('p', { class: 'answer', role: 'status' });
  const el = h('div', { class: 'summary' }, answer);
  let lines: HTMLElement[] = [];
  let shown = '';
  let every: SummaryWords[] | null = null;

  function put(next: HTMLElement[]) {
    for (const line of lines) line.remove();
    lines = next;
    el.prepend(...lines);
  }

  /** The widest of some lines, measured together so that the page is laid out once. */
  function widest(lines: Line[]): Line {
    const unique = [...new Map(lines.map(line => [line.label + line.text, line])).values()];
    const probe = h('div', { class: 'summary-probe', 'aria-hidden': 'true' }, unique.map(line => h('div', {}, said(line))));
    el.append(probe);
    const widths = [...probe.children].map(row => (row.firstElementChild as HTMLElement).offsetWidth);
    probe.remove();
    return unique[widths.indexOf(Math.max(...widths))]!;
  }

  /** Room for the longest words of this lift, so that the map below never moves in a replay. */
  function reserve() {
    if (el.clientWidth === 0) return;
    every ??= everySummary(lift, book.coast, book.now, units, options);
    const now = lines;
    const longest: SummaryWords = { best: widest(every.map(w => w.best)), lately: { ...widest(every.map(w => w.lately)), colour: 'water' } };
    el.style.minHeight = '';
    el.classList.remove('answered');
    answer.style.position = 'absolute';
    put(linesOf(longest));
    const room = Math.ceil(el.getBoundingClientRect().height);
    put(now);
    answer.style.position = '';
    el.classList.toggle('answered', answer.childNodes.length > 0);
    el.style.minHeight = `${room}px`;
  }

  // Larger text makes the lines taller, which the observer sees too.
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
    show(t, now) {
      const words = summaryWords(lift, now, t, units, options);
      const next = JSON.stringify(words);
      if (next === shown) return;
      shown = next;
      put(linesOf(words));
    },
    answer(words) {
      swap(answer, words && [h('strong', {}, `${words.title}.`), ' ', words.text]);
      el.classList.toggle('answered', words !== null);
    },
  };
}
