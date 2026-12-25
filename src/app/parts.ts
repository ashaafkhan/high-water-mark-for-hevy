// Pieces that more than one view uses.
import type { Book } from './book';
import type { Context } from './context';
import { oneSet } from './diagram';
import { button, h, name } from './dom';
import { engine } from './adapters/engine';
import { insights } from './adapters/insights';
import { date, list, plural, setText } from './format';
import { hrefOf } from './router';
import { breakAt, justPast, leadLift, REASONS, type Reason } from './words';
import type { Corner, Lift, Mark, Units } from '../types';

export const heading = (...text: Parameters<typeof h>[2][]) => h('h1', { tabindex: '-1' }, ...text);

export const liftHref = (book: Book, lift: Lift, on?: string) =>
  hrefOf({ page: 'lift', sample: book.sample, id: book.addressOf(lift.key), on });

/** The lift shown when nobody has chosen one. In the sample that is a lift most people know, with a clear shape. */
export const firstLift = (book: Book): Lift | null =>
  (book.sample ? book.liftAt('lat-pulldown-cable') : null) ?? book.coast.lifts[0] ?? null;

export interface Ground { id: string; lift: Lift; set: Mark }
/** The latest new ground, with the same set that leads that session's page. Null when there is none. */
export function latestGround(book: Book): Ground | null {
  const id = insights.latestNewGround(book.workouts, book.coast);
  const report = id && engine.sessionReport(book.coast, book.workouts, id);
  const lead = report && insights.lead(report, book.coast);
  if (!id || !lead || lead.kind !== 'new-ground') return null;
  const lift = leadLift(lead, book.coast);
  return lift && { id, lift, set: lead.set };
}
export const groundLine = ({ lift, set }: Ground, units: Units) =>
  ['Latest new ground: ', h('strong', {}, name(lift.title)), `, ${setText(set, units)}${set.type === 'dropset' ? ', a drop set' : ''}, on ${date(set.t)}.`];

/** What the timeline says when there is no training to speak of. A break that has not ended is stated as a date, not counted up. */
export function awayCaption(book: Book, t: number): { caption: string; away: boolean } | null {
  const away = breakAt(book.breaks, t);
  if (!away) return null;
  return away.ongoing ? { caption: `Last session ${date(book.lastSession(t) ?? t)}`, away: false } : { caption: `Day ${away.day} of a ${away.days}-day break`, away: true };
}

/** How a map of one lift is read, folded away under it. `notes` hold what only some maps need. */
export function howToRead(book: Book, { window, notes, timeline }: { window: HTMLElement; notes: HTMLElement; timeline: boolean }): HTMLElement {
  return h('details', { class: 'fold how-to-read', 'data-keep': 'key' }, h('summary', {}, 'How to read this map'),
    h('div', { class: 'read-map' },
      h('div', { class: 'read-rule' }, oneSet(), h('p', {}, 'Weight goes right, reps go up. One set also covers everything lighter with fewer reps. Put all the sets together and you get the thick line, the high-water mark. It only moves outwards.')),
      window,
      timeline && h('p', {}, 'The timeline below: the line is how many weight and rep combinations had been reached. Blue is how many were matched lately. The marked gaps are days without training.'),
      notes,
      h('a', { href: hrefOf({ page: 'how', sample: book.sample }), class: 'link' }, 'How it works')));
}

export function notMapped(book: Book, items: { title: string; reason: Reason }[]): HTMLElement | null {
  if (items.length === 0) return null;
  return h('section', { class: 'unmapped' },
    h('h2', {}, 'Not on a map'),
    h('ul', {}, items.map(item => h('li', {}, name(item.title), h('span', { class: 'soft' }, ` ${REASONS[item.reason]}`),
      item.reason === 'hidden' && [' ', h('a', { href: hrefOf({ page: 'data', sample: book.sample }) }, 'Put them back under Your data')]))));
}

/** Combinations never done, one rep past the most so far, for a place with a single line. They belong to the whole history, not to one session. */
export function justPastLine(book: Book, lift: Lift, units: Units): HTMLElement | null {
  if (insights.liftState(lift, book.coast, book.now) === 'retired') return null;
  const steps = justPast(lift, units, 3);
  return steps.length === 0 ? null : h('p', { class: 'just-past' }, h('strong', {}, 'Just past the mark'), `, never done yet: ${list(steps.map(s => s.title))}.`);
}

// ---------- Hiding a set, and taking that back ----------

/** The set hidden last, offered back on the page where it was hidden. */
let undo: { place: string; mark: Mark; title: string } | null = null;
const placeOf = ({ route }: Context) => `${route.sample}/${route.page}/${route.id ?? ''}`;

export function hideSet(ctx: Context, book: Book, title: string, mark: Mark): void {
  book.hide(mark, true);
  undo = { place: placeOf(ctx), mark, title };
  ctx.announce(`${setText(mark, ctx.prefs.units)} on ${date(mark.t)} is hidden from the map of ${title}. Hevy is unchanged.`);
  ctx.redraw();
  document.querySelector<HTMLElement>('[data-undo]')?.focus();
}

export function undoNote(ctx: Context, book: Book): HTMLElement | null {
  if (undo && undo.place !== placeOf(ctx)) undo = null;
  if (!undo) return null;
  const { mark, title } = undo;
  return h('p', { class: 'undo' }, 'Hidden: ', name(title), `, ${setText(mark, ctx.prefs.units)} on ${date(mark.t)}. Hevy is unchanged. `, button('Put it back', () => {
    undo = null;
    book.hide(mark, false);
    ctx.announce('The set is back on the map.');
    ctx.redraw();
    document.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }, { class: 'link', 'data-undo': true }));
}

/** The dates and counts of a lift leave its hidden sets out, so the page says that there are some. */
export function hiddenNote(book: Book, lift: Lift): HTMLElement | null {
  const n = book.hiddenOn(lift);
  return n === 0 ? null : h('p', { class: 'hidden-note' }, `${plural(n, 'set')} of this lift ${n === 1 ? 'is' : 'are'} hidden here. The map, dates and counts leave ${n === 1 ? 'it' : 'them'} out. `,
    h('a', { href: hrefOf({ page: 'data', sample: book.sample }), class: 'link inline' }, 'Show hidden sets'));
}

/** A set far past every earlier one, with nothing near it since. Only the lifter knows whether it is right. */
export function typoNote(ctx: Context, book: Book, title: string, mark: Mark): HTMLElement {
  return h('div', { class: 'typo' },
    h('p', {}, h('strong', {}, `Possible typo: ${setText(mark, ctx.prefs.units)}. `), 'It is far heavier than every earlier set, and no later set comes near it. Hiding it changes this app only, never Hevy.'),
    h('div', { class: 'row' },
      button('Hide this set', () => hideSet(ctx, book, title, mark), { class: 'btn' }),
      button('It is right', () => {
        book.keep(mark);
        ctx.announce('Noted. This set stays on the map.');
        ctx.redraw();
      }, { class: 'link' })));
}

// ---------- Weight and rep buttons ----------

export interface Steppers {
  el: HTMLElement;
  set(spot: Corner | null, units: Units): void;
  focus(): void;
}

/** Moves the picked spot one weight or one rep at a time. The way to the map for keyboards, switches and thumbs. */
export function steppers(lift: Lift, mostReps: number, start: () => Corner, onPick: (spot: Corner) => void, onLimit: (text: string) => void): Steppers {
  let spot: Corner | null = null;
  const columnOf = (kg: number) => Math.max(0, lift.weights.findLastIndex(w => w <= kg + 0.05));
  const step = (label: string, sign: string, atLimit: string, moved: (from: { column: number; reps: number }) => { column: number; reps: number }) => {
    const next = () => {
      const from = spot ?? start();
      const at = { column: columnOf(from.kg), reps: from.reps };
      const to = spot ? moved(at) : at;
      const inside = to.column >= 0 && to.column < lift.weights.length && to.reps >= 1 && to.reps <= mostReps;
      return inside ? { kg: lift.weights[to.column]!, reps: to.reps } : null;
    };
    const el = button(sign, () => {
      const to = next();
      if (to) onPick(to);
      else onLimit(atLimit);
    }, { class: 'square', 'aria-label': label });
    return { el, check: () => el.setAttribute('aria-disabled', String(next() === null)) };
  };
  const lighter = step('Lighter', '−', 'Lightest weight on this map.', ({ column, reps }) => ({ column: column - 1, reps }));
  const heavier = step('Heavier', '+', 'Heaviest weight on this map.', ({ column, reps }) => ({ column: column + 1, reps }));
  const fewer = step('Fewer reps', '−', 'One rep is the lowest.', ({ column, reps }) => ({ column, reps: reps - 1 }));
  const more = step('More reps', '+', 'The highest rep count on this map.', ({ column, reps }) => ({ column, reps: reps + 1 }));
  const kg = h('span', { class: 'step-value' });
  const reps = h('span', { class: 'step-value' });
  return {
    el: h('div', { class: 'steppers', role: 'group', 'aria-label': 'Look up a weight and rep count' },
      h('div', { class: 'stepper' }, lighter.el, kg, heavier.el),
      h('div', { class: 'stepper' }, fewer.el, reps, more.el)),
    set(next, units) {
      spot = next;
      const [weightText, repsText] = next ? setText(next, units).split('×').map(s => s.trim()) : ['Weight', 'Reps'];
      kg.textContent = weightText!;
      reps.textContent = next ? `${repsText} ${next.reps === 1 ? 'rep' : 'reps'}` : repsText!;
      for (const { check } of [lighter, heavier, fewer, more]) check();
    },
    focus: () => heavier.el.focus({ preventScroll: true }),
  };
}
