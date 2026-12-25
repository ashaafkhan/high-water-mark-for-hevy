import type { Book } from '../book';
import { createChart, shortKeyOf, updateShortKey } from '../chart';
import type { Context, Notice, View } from '../context';
import { button, h, name, swap } from '../dom';
import { date, dayOf, plural } from '../format';
import { awayCaption, firstLift, heading, liftHref } from '../parts';
import { reducedMotion } from '../prefs';
import { hrefOf } from '../router';
import { createTimeline, type Timeline } from '../timeline';
import { liftNow, spotNote } from '../words';
import type { Corner } from '../../types';

const NOTICES: Record<Notice, string> = {
  denied: 'You chose not to connect. Nothing was read and nothing was saved. The sample is open without an account.',
  failed: 'The login did not finish. Nothing was saved. Login links work once and expire after a few minutes, so please start again.',
  closed: 'Connecting a Hevy account is not open right now. The sample shows everything the app does.',
  expired: 'Your connection to Hevy has ended, so the copy saved in this browser was cleared. Hevy still has everything. Connect again to draw the maps.',
  ended: 'Connecting to Hevy has been closed, so the copy saved in this browser was cleared. Hevy still has everything. The sample stays open.',
  unfinished: 'This did not finish. The saved copy was cleared where possible, but the sign-in cookie, and perhaps some data, may still be in this browser. The app finishes it the next time it is open with a connection. You can also end the access in your Hevy settings.',
  disconnected: 'Disconnected. The sign-in cookie, the saved sessions and the hidden sets are gone from this browser. To end the access at Hevy too, open your Hevy settings, then Apps and AI plugins, and remove the app there.',
};

const FACTS: [string, string][] = [
  ['What it does', 'Draws a map of each lift from the sets you logged, and shows what the last session added. It cannot change anything in Hevy.'],
  ['One permission', 'read-workout: your sessions, exercises, sets and effort ratings. Hevy also sends every connected app your username and picture address. The picture address is thrown away.'],
  ['Who receives it', 'Your sessions pass through our hosting company, Vercel, to this browser. No database, no analytics, no advertising, no AI.'],
  ['What is kept', 'A copy in this browser until you disconnect. If 30 days pass without an update from Hevy, it is deleted the next time you open the app. An encrypted sign-in cookie.'],
];

/** The living map: one lift of the sample, played from its first session to the last. */
function livingMap(ctx: Context, book: Book): { el: HTMLElement[]; start(): void; destroy(): void } {
  const lift = firstLift(book)!;
  const { units } = ctx.prefs;
  let selected: Corner | null = null;
  let timeline: Timeline;
  const hint = () => ['Tap a spot to see when it was first reached, or ', h('a', { href: liftHref(book, lift), class: 'link inline' }, 'open this lift'), ' to look one up with buttons.'];
  const note = h('p', { class: 'figure-note', role: 'status' }, hint());
  const scene = (t: number) => ({ lift, t, units, selected });
  const chart = createChart(book, spot => {
    selected = spot;
    timeline.stop();
    chart.update(scene(timeline.t));
    const found = spot && spotNote(lift, spot, timeline.t, book.now, units);
    swap(note, found ? [h('strong', {}, `${found.title}. `), found.land === 'dry' ? found.lines.slice(0, 2).join(' ') : found.lines[0]] : hint());
  });
  const key = shortKeyOf(book, scene(book.now), chart.counts);
  chart.onCounts(() => updateShortKey(key, book, scene(timeline.t), chart.counts));
  let driven = false;
  let shownDay = NaN;
  timeline = createTimeline({
    book, lift, subject: lift.title, on: undefined,
    draw(t, resting) {
      if (resting || !driven) chart.update(scene(t));
      if (resting || dayOf(t) !== shownDay) {
        shownDay = dayOf(t);
        updateShortKey(key, book, scene(t), chart.counts);
      }
      const now = liftNow(lift, book.coast, t);
      return awayCaption(book, t) ?? { caption: now.covered === 0 ? `Not done in the last ${now.window} days` : `${plural(now.days, 'training day')} on this lift`, away: false };
    },
    async run(from, to, ms, onTick) {
      driven = true;
      await chart.replay(from, to, ms, onTick);
      driven = false;
    },
    remember() {},
    announce: text => ctx.announce(text),
  });
  // The replay waits until most of the map can be seen, or it would play to nobody.
  const seen = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return;
    seen.disconnect();
    timeline.playAll();
  }, { threshold: 0.6 });
  return {
    el: [
      h('figcaption', {}, h('a', { href: liftHref(book, lift), class: 'figure-title' }, name(lift.title)),
        h('span', { class: 'sets' }, `Sample. One real lifter, ${date(book.coast.firstT)} to ${date(book.coast.lastT)}`)),
      chart.canvas, timeline.el, key, note,
    ],
    start() {
      timeline.show();
      if (!reducedMotion()) seen.observe(chart.canvas);
    },
    destroy() {
      seen.disconnect();
      timeline.destroy();
      chart.destroy();
    },
  };
}

export function landingView(ctx: Context): View {
  const { session, notice } = ctx;
  const open = session?.mode === 'signed-out' ? session.connectOpen : null;
  const sample = (strong: boolean) => h('a', { href: hrefOf({ page: 'session', sample: true }), class: strong ? 'btn strong' : 'btn' }, 'Explore the sample');
  const connect = () => button('Connect Hevy', () => void ctx.connect(), { class: 'btn strong', disabled: open === null });
  const offline = !navigator.onLine;

  const figure = h('figure', { class: 'landing-figure', 'aria-busy': 'true' });
  let living: ReturnType<typeof livingMap> | null = null;
  let gone = false;
  ctx.loadSample().then(book => {
    if (gone) return;
    living = livingMap(ctx, book);
    swap(figure, living.el);
    figure.removeAttribute('aria-busy');
    living.start();
  }, () => {
    figure.removeAttribute('aria-busy');
    swap(figure, h('p', { class: 'figure-note' }, 'The sample map could not be loaded.'));
  });

  return {
    title: 'A map of your lifting',
    main: [
      h('div', { class: 'landing' },
        h('div', { class: 'landing-text' },
          notice && h('p', { class: 'notice', role: 'status' }, NOTICES[notice]),
          notice === 'unfinished' && button('Try again', () => void ctx.disconnect(), { class: 'btn notice-again' }),
          heading('A map of how far each lift has reached.'),
          h('p', { class: 'landing-lede' }, 'Every weight and rep count you have matched or beaten in Hevy, and the date you first got there.'),
          h('div', { class: 'row' }, open === false ? sample(true) : [connect(), sample(false)])),
        figure,
        h('div', { class: 'landing-more' },
          open === false
            ? notice !== 'closed' && notice !== 'ended' && h('p', { class: 'small-print' }, offline ? 'This device is offline.' : 'Connecting a Hevy account is not available right now. The sample shows everything the app does.')
            : h('p', { class: 'small-print' }, 'Reads your sessions and changes nothing. They pass through our host, Vercel, and are saved only in this browser. ', h('a', { href: '/privacy' }, 'Privacy notice')))),
      h('section', { class: 'cartouche', 'aria-labelledby': 'before' },
        h('h2', { id: 'before' }, 'Before you connect'),
        h('dl', {}, FACTS.map(([term, text]) => h('div', {}, h('dt', {}, term), h('dd', {}, text)))),
        h('p', { class: 'cartouche-foot' }, h('a', { href: '/privacy' }, 'Privacy notice'), h('a', { href: '/how' }, 'How it works'), h('a', { href: '/data' }, 'How to stop and delete'))),
    ],
    destroy() {
      gone = true;
      living?.destroy();
    },
  };
}
