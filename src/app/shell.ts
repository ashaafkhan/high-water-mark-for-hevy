import { BRAND } from '../brand';
import type { Lift, Units } from '../types';
import type { Book } from './book';
import type { View } from './context';
import { button, h, icon, swap } from './dom';
import { date } from './format';
import type { Prefs } from './prefs';
import { firstLift } from './parts';
import { hrefOf, type Page, type Route } from './router';

export interface Actions { setUnits(units: Units): void; toggleTheme(): void; retry(): void; showNews(): void }
export interface Shell {
  nodes: HTMLElement[];
  main: HTMLElement;
  /** `expecting`: sessions are on their way. `lift`: the one looked at last. `news`: changes that wait to be shown. `closed`: known, not just supposed, that no account can connect. */
  update(now: { route: Route; book: Book | null; lift: Lift | null; expecting: boolean; updating: boolean; news: string | null; closed: boolean }): void;
  show(view: View): void;
  announce(text: string): void;
}

/** The frame around every view. It is built once, so focus in the header survives a change of view. */
export function createShell(prefs: Prefs, actions: Actions): Shell {
  const main = h('main', { id: 'main' });
  const strip = h('div', { class: 'strip-slot' });
  const live = h('div', { class: 'vh', 'aria-live': 'polite' });
  const banner = h('section', { class: 'banner', 'aria-label': 'Whose sessions these are' });
  /** Lies on the border of the page, so nothing moves when it comes and goes. */
  const asking = h('p', { class: 'asking', role: 'status' });
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Maps' });
  const small = h('nav', { 'aria-label': 'About' });

  const units = (['kg', 'lb'] as const).map(unit => button(unit, () => actions.setUnits(unit), { 'aria-label': unit === 'kg' ? 'kg, kilograms' : 'lb, pounds' }));
  const theme = button(icon('night'), actions.toggleTheme, { class: 'square plain-square' });
  const brand = h('a', { class: 'brand', href: '/' }, BRAND.name, h('span', { class: 'brand-for' }, ` ${BRAND.fullName.slice(BRAND.name.length).trim()}`));
  const header = h('header', { class: 'top' },
    h('div', { class: 'top-row' }, brand, tabs, banner,
      h('div', { class: 'tools' }, h('div', { class: 'units', role: 'group', 'aria-label': 'Weight unit' }, units), theme)),
    h('div', { class: 'neatline', 'aria-hidden': 'true' }), asking);
  const footer = h('footer', { class: 'foot' }, small, h('p', {}, BRAND.independence));
  const skip = h('a', { class: 'skip', href: '#main' }, 'Skip to content');
  skip.addEventListener('click', event => {
    event.preventDefault();
    main.querySelector<HTMLElement>('h1')?.focus();
  });
  const toStrip = button('Skip to timeline', () => strip.querySelector('button')?.focus(), { class: 'skip', hidden: true });

  // The timeline lies over the page. The page keeps clear of it, and so does whatever has the focus.
  let covered = 0;
  const measure = () => {
    const el = strip.firstElementChild as HTMLElement | null;
    // With very large text it would cover too much, so it then scrolls with the page.
    strip.classList.toggle('flows', el !== null && el.offsetHeight > innerHeight * 0.36);
    covered = el && getComputedStyle(el).position === 'fixed' ? el.offsetHeight : 0;
    document.documentElement.style.setProperty('--strip', `${covered}px`);
  };
  const watcher = new ResizeObserver(measure);
  addEventListener('resize', measure);
  document.addEventListener('focusin', event => {
    const el = event.target as HTMLElement;
    if (covered === 0 || !(main.contains(el) || footer.contains(el)) || !el.matches(':focus-visible')) return;
    const hidden = el.getBoundingClientRect().bottom + 12 - (innerHeight - covered);
    if (hidden > 0) scrollBy(0, hidden);
  });

  return {
    nodes: [skip, toStrip, header, main, strip, footer, live],
    main,
    update({ route, book, lift: last, expecting, updating, news, closed }) {
      units.forEach((el, i) => el.setAttribute('aria-pressed', String(prefs.units === (i === 0 ? 'kg' : 'lb'))));
      theme.setAttribute('aria-label', prefs.theme === 'dark' ? 'Switch to the light chart' : 'Switch to the night chart');
      theme.title = prefs.theme === 'dark' ? 'Light chart' : 'Night chart';

      const { sample } = route;
      const link = (page: Page, text: string, id?: string) =>
        h('a', { href: hrefOf({ page, sample, id }), 'aria-current': route.page === page && 'page' }, text);
      const lift = book && (book.liftAt(route.page === 'lift' ? route.id ?? '' : '') ?? book.lift(last?.key ?? null) ?? firstLift(book));
      swap(tabs, (book ? book.sessions.length > 0 : expecting) && [
        link('session', sample ? 'Session' : 'Last session'),
        link('lifts', 'All lifts'),
        book && lift ? link('lift', 'One lift', book.addressOf(lift.key)) : !book && h('span', { class: 'tab-off' }, 'One lift'),
      ]);
      tabs.hidden = tabs.childElementCount === 0;
      swap(small, link('how', 'How it works'), link('data', 'Your data'), h('a', { href: '/privacy', 'aria-current': route.page === 'privacy' && 'page' }, 'Privacy'));

      const say = sample
        ? [h('span', {}, h('strong', {}, 'Sample. '), "One real lifter's log", book && ` to ${date(book.coast.lastT)}`, h('span', { class: 'banner-more' }, ', shown with permission'), '.'), h('a', { href: '/' }, closed ? 'Start page' : 'Use your own')]
        : book?.offline
          ? [h('span', {}, h('strong', {}, 'Saved copy. '), book.syncedAt === null ? 'Hevy could not be asked for changes' : `Last updated from Hevy on ${date(book.syncedAt)}`, ', so newer sessions may be missing.'), button('Try again', actions.retry, { class: 'link' })]
          : null;
      swap(banner, say);
      banner.classList.toggle('short', sample);
      const note = news ?? (updating ? 'Saved copy. Asking Hevy for changes.' : '');
      if (asking.dataset.note !== note) {
        asking.dataset.note = note;
        swap(asking, news ? [h('span', {}, news), ' ', button('Show', actions.showNews, { class: 'link' })] : note);
        asking.classList.toggle('news', Boolean(news));
      }
      banner.hidden = say === null;
    },
    show(view) {
      swap(main, view.main);
      swap(strip, view.strip);
      toStrip.hidden = view.strip === undefined;
      watcher.disconnect();
      if (view.strip) watcher.observe(view.strip);
      measure();
      document.body.classList.toggle('has-strip', view.strip !== undefined);
    },
    announce(text) {
      // Emptied first, so the same words twice are still read twice.
      live.textContent = '';
      setTimeout(() => { live.textContent = text; }, 60);
    },
  };
}
