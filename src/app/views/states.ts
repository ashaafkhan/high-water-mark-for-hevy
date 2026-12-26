// Pages for the moments when there is no map to show.
import type { Book } from '../book';
import type { Context, View } from '../context';
import type { Lift } from '../../types';
import { button, h, svg } from '../dom';
import { count, date, plural } from '../format';
import { heading, notMapped } from '../parts';
import { whyNothing } from '../words';
import { hrefOf } from '../router';

/** An empty chart: the border and the grid, and nothing reached yet. */
const blankChart = () => svg('svg', { viewBox: '0 0 120 90', class: 'blank-chart', 'aria-hidden': 'true' },
  svg('path', { class: 'blank-grid', d: 'M12 24H114M12 42H114M12 60H114M32.4 6V78M52.8 6V78M73.2 6V78M93.6 6V78' }),
  svg('path', { class: 'blank-frame', d: 'M9 6H114V81H9ZM12 6V78H114' }),
  svg('path', { class: 'blank-bar', d: 'M12 79.500H32.4M52.8 79.500H73.2M93.6 79.500H114M10.500 78V60M10.500 42V24' }));

const page = (title: string, text: (Node | string)[], actions: (Node | false)[], picture = true): View => ({
  title,
  standIn: true,
  main: [h('div', { class: 'state-page' },
    h('div', {}, heading(title), text.map(t => (typeof t === 'string' ? h('p', {}, t) : t)), h('div', { class: 'row' }, actions)),
    picture && blankChart())],
});

export const sampleLink = (label = 'Explore the sample') => h('a', { href: hrefOf({ page: 'session', sample: true }), class: 'btn' }, label);

export function emptyView(ctx: Context): View {
  return page('No sessions in Hevy yet', [
    'The connection works. There is nothing to draw until a session with a weight and a rep count is saved in Hevy.',
    'The first session already gets a map. New ground is called from the fourth training day of a lift.',
  ], [button('Look again', () => ctx.retry(), { class: 'btn strong' }), sampleLink('See the sample')]);
}

/** Workouts, but none with a weight and a rep count. */
export function unmappableView(book: Book): View {
  const others = book.notMapped.filter(n => n.reason !== 'hidden');
  const view = book.hiddenMarks().length > 0 ? page(others.length === 0 ? 'Every set is hidden' : 'Every set for a map is hidden', ['Put sets back under Your data to draw the map again.'], [h('a', { href: hrefOf({ page: 'data', sample: book.sample }), class: 'btn strong' }, 'Your data')]) : page('Nothing here goes on a map', [
    `${plural(book.coast.workouts, 'session')} read, ${date(book.coast.firstT)} to ${date(book.coast.lastT)}. ${whyNothing(book.notMapped.map(n => n.reason))}`,
  ], [sampleLink('See the sample')]);
  const list = notMapped(book, book.notMapped);
  if (list) view.main.push(list);
  return view;
}

/** The lift is still there, but nothing of it may be drawn. */
export function allHiddenView(ctx: Context, book: Book, lift: Lift): View {
  const marks = book.hiddenMarks().map(m => m.mark).filter(m => lift.marks.includes(m));
  const view = page(`All sets of ${lift.title.trim() || 'Untitled'} are hidden`, [`${plural(marks.length, 'set')} left out of the maps here. Hevy is unchanged.`], [
    button('Put it back', () => {
      for (const mark of marks) book.hide(mark, false);
      ctx.announce('The lift is back on the maps.');
      ctx.redraw();
    }, { class: 'btn strong', 'data-undo': true }),
    h('a', { href: hrefOf({ page: 'lifts', sample: book.sample }), class: 'btn' }, 'All lifts'),
  ]);
  // Browsers keep page titles after a disconnect, so for a connected account they name no lift.
  return book.sample ? view : { ...view, title: 'One lift' };
}

export function missingView(ctx: Context, title = 'No page at this address', text = 'The address may be mistyped or out of date.'): View {
  const { book } = ctx;
  return page(title, [text], [
    book
      ? h('a', { href: hrefOf({ page: 'session', sample: book.sample }), class: 'btn strong' }, book.sample ? 'Session' : 'Last session')
      : h('a', { href: '/', class: 'btn strong' }, 'Start page'),
    book && h('a', { href: hrefOf({ page: 'lifts', sample: book.sample }), class: 'btn' }, 'All lifts'),
  ].filter(el => el !== null));
}

export type LoadFailure = 'busy' | 'unavailable' | 'offline' | 'sample';

export function failedView(ctx: Context, failure: LoadFailure): View {
  const again = button('Try again', () => ctx.retry(), { class: 'btn strong' });
  switch (failure) {
    case 'busy':
      return page('Hevy is limiting requests', [
        'Hevy allows a fixed number of requests every five minutes, shared by everyone using this app. The limit was still reached after several tries.',
        'You are still connected. Nothing was lost. Wait a few minutes, then try again.',
      ], [again, sampleLink()]);
    case 'offline':
      return page('No connection', [
        'This device is offline, and no saved copy of your history could be opened.',
        'You have not been signed out. Try again when the connection is back.',
      ], [again]);
    case 'unavailable':
      return page('Your sessions could not be loaded', [
        'The server or Hevy did not answer as expected. You have not been signed out.',
      ], [again, sampleLink()]);
    case 'sample':
      return page('The sample could not be loaded', ['Check the connection, then try again.'], [again]);
  }
}

export interface Loading extends View { progress(done: number, total: number): void }

/** Progress as the scale bar of a chart: one step for each tenth of the history. */
export function loadingView(sample: boolean, returning: boolean): Loading {
  const text = h('p', { class: 'load-text', role: 'status' }, sample ? 'Opening the sample.' : returning ? 'Opening your saved history and asking Hevy for changes.' : 'Asking Hevy how many sessions there are.');
  const slow = h('p', { class: 'soft' });
  const steps = Array.from({ length: 10 }, () => h('span', {}, h('i', {})));
  const bar = h('div', { class: 'scale-bar', role: 'progressbar', 'aria-label': 'Sessions loaded', 'aria-valuemin': 0 }, steps);
  let last = Date.now();
  const watch = window.setInterval(() => {
    const seconds = Math.round((Date.now() - last) / 1000);
    slow.textContent = seconds < 8 || sample ? ''
      : `No answer for ${plural(seconds, 'second')}. Hevy limits how often an app may ask, so the app waits and asks again by itself. What has loaded is kept.`;
  }, 1000);

  return {
    title: sample ? 'Opening the sample' : 'Loading',
    main: [h('div', { class: 'state-page loading' }, h('div', {}, heading(sample ? 'Opening the sample' : 'Reading your sessions'), text, !sample && bar, slow))],
    progress(done, total) {
      last = Date.now();
      slow.textContent = '';
      bar.setAttribute('aria-valuemax', String(total));
      bar.setAttribute('aria-valuenow', String(done));
      const share = total === 0 ? 1 : done / total;
      steps.forEach((step, i) => { (step.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.min(1, Math.max(0, share * 10 - i))})`; });
      text.textContent = total === 0 ? 'No sessions in Hevy yet.' : done >= total ? `${plural(total, 'session')} read. Drawing the maps.` : `${count(done)} of ${plural(total, 'session')} read.`;
    },
    destroy: () => clearInterval(watch),
  };
}
