import type { Context, View } from '../context';
import { button, h, name, swap } from '../dom';
import { count, date, plural, setText } from '../format';
import { heading } from '../parts';

const HEVY_SETTINGS = 'https://hevy.com/settings';
/** A page cannot delete the browser's own list of visited pages. */
export const HISTORY_NOTE = 'Your browser\'s own history may still list pages you opened here, with names of lifts in their addresses. Clear it there on a shared device.';
const hevyLink = () => h('a', { class: 'link', href: HEVY_SETTINGS, rel: 'noopener', target: '_blank' }, 'Open Hevy settings (new tab)');

function hiddenSets(ctx: Context): HTMLElement | null {
  const { book, prefs } = ctx;
  if (!book) return null;
  const marks = book.hiddenMarks();
  return h('section', {}, h('h2', {}, 'Hidden sets'),
    marks.length === 0
      ? h('p', {}, 'None. Sets can be hidden from the page of a lift, for example when a weight was mistyped.')
      : [h('p', {}, 'Left out of every map here. Unchanged in Hevy.'),
        h('ul', { class: 'hidden-list' }, marks.map(({ title, mark }) => h('li', {},
          h('span', {}, name(title), `: ${setText(mark, prefs.units)}, ${date(mark.t)}`),
          button('Put back', () => {
            book.hide(mark, false);
            ctx.announce('The set is back on the map.');
            ctx.redraw();
          }, { class: 'btn', 'aria-label': `Put back ${setText(mark, prefs.units)} on ${date(mark.t)}` }))))]);
}

function disconnectPart(ctx: Context): HTMLElement {
  const status = h('p', { role: 'status' });
  const actions = h('div', { class: 'row' });
  const ask = () => swap(actions, button('Disconnect and delete', confirm, { class: 'btn strong' }));
  function confirm() {
    const yes = button('Yes, disconnect and delete', async () => {
      yes.disabled = true;
      status.textContent = 'Disconnecting.';
      await ctx.disconnect();
    }, { class: 'btn strong' });
    swap(actions, yes, button('Cancel', () => {
      ask();
      status.textContent = '';
      actions.querySelector('button')?.focus();
    }, { class: 'link' }));
    status.textContent = 'This removes the sign-in cookie, the saved sessions and the hidden sets from this browser. Hevy keeps your history.';
    yes.focus();
  }
  ask();
  return h('section', {}, h('h2', {}, 'Stop and delete'),
    h('ol', { class: 'steps' },
      h('li', {}, h('p', {}, 'Disconnect here. This deletes your Hevy data from this browser. Your choice of kg or lb and of the light or night chart stays.'), actions, status),
      h('li', {}, h('p', {}, 'Then end the access at Hevy: open your settings there, then Apps and AI plugins, and remove the app. '), hevyLink())),
    h('p', { class: 'soft' }, 'If you only remove the app in Hevy, the access ends at once, but the saved copy stays here until the app is next opened. Do step 1 in every browser you used. Posters you saved are yours and are not deleted.'),
    h('p', { class: 'soft' }, HISTORY_NOTE));
}

export function dataView(ctx: Context): View {
  const { book } = ctx;
  if (book?.sample) {
    return {
      title: 'Your data',
      main: [h('div', { class: 'reading' }, heading('Your data'),
        h('p', { class: 'lede' }, 'You are looking at the sample, so there is none of your data here.'),
        h('p', {}, `The sample is ${plural(book.workouts.length, 'session')} of one real lifter, published with permission: lifts, sets, effort ratings and dates. No name, notes or photos. The times of day are left out. Session names were replaced with plain ones.`),
        hiddenSets(ctx),
        h('p', {}, 'Units, colours and hidden sample sets are remembered in this browser.'))],
    };
  }
  if (!book) {
    return {
      title: 'Your data',
      main: [h('div', { class: 'reading' }, heading('Your data'),
        h('p', { class: 'lede' }, 'No Hevy account is connected in this browser, and no sessions are saved here.'),
        h('h2', {}, 'If you connect'),
        h('ul', { class: 'plain' },
          h('li', {}, 'Your sessions are saved in this browser, and nowhere else by this app.'),
          h('li', {}, 'An encrypted cookie keeps you signed in. Only our server can read it.'),
          h('li', {}, 'This page gets one button that removes both.')),
        h('h2', {}, 'If you connected before'),
        h('p', {}, 'The access may still be listed at Hevy. In your settings there, open Apps and AI plugins to remove it. '), hevyLink(),
        h('p', {}, h('a', { href: '/privacy', class: 'link' }, 'Privacy notice')))],
    };
  }
  const { coast } = book;
  return {
    title: 'Your data',
    main: [h('div', { class: 'reading' }, heading('Your data'),
      h('section', {}, h('h2', {}, 'What this browser holds'),
        h('dl', { class: 'terms' },
          book.username !== null && h('div', {}, h('dt', {}, 'Account'), h('dd', {}, name(book.username))),
          h('div', {}, h('dt', {}, 'Sessions'), h('dd', {}, coast.workouts === 0 ? 'None' : `${count(coast.workouts)}, from ${date(coast.firstT)} to ${date(coast.lastT)}`)),
          h('div', {}, h('dt', {}, 'Lifts'), h('dd', {}, `${count(coast.lifts.length)} on maps, ${count(coast.notMapped.length)} not mapped`)),
          h('div', {}, h('dt', {}, 'Sign-in'), h('dd', {}, 'An encrypted cookie that only our server can read'))),
        h('p', {}, 'Our server passes sessions from Hevy to this browser and does not save them. The copy here is deleted when you disconnect, or after 30 days without an update from Hevy, the next time the app opens.')),
      hiddenSets(ctx),
      disconnectPart(ctx),
      h('p', {}, h('a', { href: '/privacy', class: 'link' }, 'Privacy notice')))],
  };
}
