import type { Book } from '../book';
import { createChart, fullestKey, keepRoom, shortKeyOf, updateShortKey } from '../chart';
import type { Context, Notice, View } from '../context';
import { button, h, name, swap } from '../dom';
import { date, dayOf, plural } from '../format';
import { LEDE, SAMPLE_GROUND, TELLS } from '../pages';
import { awayCaption, firstLift, heading, liftHref } from '../parts';
import { reducedMotion } from '../prefs';
import { quietSessions, quietWords } from '../records';
import { hrefOf } from '../router';
import { createSummary } from '../summary';
import { createTimeline, type Timeline } from '../timeline';
import { liftNow, spotNote } from '../words';
import type { Corner } from '../../types';

const NOTICES: Record<Notice, string> = {
  denied: 'You chose not to connect. Nothing was read and nothing was saved. The sample is open without an account.',
  failed: 'The login did not finish. Nothing was saved. Login links work once and expire after a few minutes, so please start again.',
  busy: 'Hevy could not complete the login just now. Nothing was saved. Please try again in a few minutes.',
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

/** The finished map is there to be read first. Then its history plays once by itself. */
const WAIT_MS = 7_000;
const REPLAY_MS = 9_000;
/** In a replay the visitor asked for, the words change this often at most, so that they can be read. */
const WORDS_MS = 500;
/** Whatever the visitor does on the figure during the wait. A screen reader presses with a click alone. */
const TOUCHES = ['pointerdown', 'click', 'keydown', 'wheel', 'touchmove'];

/** What the map tells, in three items. The room for the count is kept while the sample loads, so nothing below moves. */
function tellsSection(): { el: HTMLElement; count(book: Book | null): void } {
  const words = h('span', {}, SAMPLE_GROUND);
  const example = h('a', { href: hrefOf({ page: 'session', sample: true }), class: 'link' }, 'See one of them');
  const counted = h('span', { class: 'pending' }, words, ' ', example);
  const item = ([term, text]: readonly [string, string], more?: Node) => h('div', {}, h('dt', {}, term), h('dd', {}, text, more));
  const notices = item(TELLS.notices, counted);
  return {
    el: h('section', { class: 'cartouche', 'aria-labelledby': 'tells' },
      h('h2', { id: 'tells' }, 'What the map tells you'),
      h('dl', {}, item(TELLS.record), notices, item(TELLS.lately))),
    count(book) {
      const found = book && quietSessions(book);
      const text = found && quietWords(found);
      if (!text) return notices.remove();
      words.textContent = text;
      example.href = book.sessionHref(found.latestId!);
      counted.classList.remove('pending');
    },
  };
}

interface Living { el: HTMLElement[]; start(): void; destroy(): void }
/** What the map had come to when the page was built anew, as when it becomes known whether accounts can connect. */
interface Kept { played: boolean; selected: Corner | null }
let kept: Kept | null = null;

/** The living map: one lift of the sample, played from its first session to the last. */
function livingMap(ctx: Context, book: Book, figure: HTMLElement, before: Kept | null): Living {
  const lift = firstLift(book)!;
  const { units } = ctx.prefs;
  let selected: Corner | null = null;
  /** The day the answer is about. On any other day it would no longer be true. */
  let pickedDay = NaN;
  let played = before?.played ?? false;
  /** True while the replay runs that nobody asked for. */
  let byItself = false;
  let timeline: Timeline;
  const hint = () => ['Tap a spot to see when it was first reached, or ', h('a', { href: liftHref(book, lift), class: 'link inline' }, 'open this lift'), ' to look one up with buttons. ', h('a', { href: hrefOf({ page: 'how', sample: false }), class: 'link inline' }, 'How to read it')];
  const note = h('p', { class: 'figure-note' }, hint());
  const scene = (t: number) => ({ lift, t, units, selected });
  const chart = createChart(book, spot => {
    settle();
    // A replay that nobody asked for has no day worth asking about. One the visitor started stops where it is.
    if (byItself) timeline.finish();
    else timeline.stop();
    pick(spot);
    chart.update(scene(timeline.t));
  });
  const summary = createSummary(book, lift, units);
  /** The first fact stands where the summary was, so that it is in view on a phone. The rest is below the key. */
  function pick(spot: Corner | null) {
    selected = spot;
    pickedDay = dayOf(timeline.t);
    const found = spot && spotNote(lift, spot, timeline.t, book.now, units);
    summary.answer(found && { title: found.title, text: found.lines[0]! });
    swap(note, found ? found.lines.slice(1).join(' ') : hint());
  }
  const key = shortKeyOf(book, scene(book.now), chart.counts);
  const reserveKey = keepRoom(key, () => fullestKey(book, scene(book.now), chart.counts));
  chart.onCounts(() => { reserveKey(); updateShortKey(key, book, scene(timeline.t), chart.counts); });
  let driven = false;
  let shownAt = -Infinity;
  timeline = createTimeline({
    book, lift, subject: lift.title, on: undefined,
    draw(t, resting) {
      const outdated = selected !== null && dayOf(t) !== pickedDay;
      if (outdated) pick(null);
      if (outdated || resting || !driven) chart.update(scene(t));
      const now = liftNow(lift, book.coast, t);
      // The replay that starts by itself leaves the words on the result, which its heading dates. Somebody may be reading them.
      if (resting || (!byItself && performance.now() - shownAt >= WORDS_MS)) {
        shownAt = performance.now();
        summary.show(t, now);
        updateShortKey(key, book, scene(t), chart.counts);
      }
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
  let waiting = 0;
  // It waits until most of the map can be seen, or it would play to nobody.
  const seen = new IntersectionObserver(entries => {
    clearTimeout(waiting);
    waiting = entries.at(-1)!.intersectionRatio >= 0.6 ? window.setTimeout(playOnce, WAIT_MS) : 0;
  }, { threshold: 0.6 });
  /** Before the wait, a touch may be no more than scrolling down to the map. */
  const touched = () => { if (waiting > 0) settle(); };
  /** No replay by itself any more on this page. */
  function settle() {
    played = true;
    clearTimeout(waiting);
    seen.disconnect();
    for (const touch of TOUCHES) figure.removeEventListener(touch, touched, true);
  }
  function playOnce() {
    settle();
    if (timeline.playing || timeline.t < book.now) return;
    byItself = true;
    void timeline.playAll(REPLAY_MS).then(() => { byItself = false; });
  }
  return {
    el: [
      h('figcaption', {}, h('a', { href: liftHref(book, lift), class: 'figure-title' }, name(lift.title)),
        h('span', { class: 'sets' }, `Sample. One real lifter, to ${date(book.now)}`)),
      summary.el, chart.canvas, key, timeline.el, note,
    ],
    start() {
      if (before?.selected) pick(before.selected);
      timeline.show();
      if (played || reducedMotion()) return;
      seen.observe(chart.canvas);
      for (const touch of TOUCHES) figure.addEventListener(touch, touched, { capture: true, passive: true });
    },
    destroy() {
      kept = { played: played && !byItself, selected };
      settle();
      timeline.destroy();
      chart.destroy();
    },
  };
}

export function landingView(ctx: Context): View {
  const { session, notice } = ctx;
  const before = kept;
  const open = session?.mode === 'signed-out' ? session.connectOpen : null;
  const sample = (strong: boolean) => h('a', { href: hrefOf({ page: 'session', sample: true }), class: strong ? 'btn strong' : 'btn' }, 'Explore the sample');
  const connect = () => button('Connect Hevy', () => void ctx.connect(), { class: 'btn strong', disabled: open === null });
  const offline = !navigator.onLine;

  const figure = h('figure', { class: 'landing-figure', 'aria-busy': 'true' });
  const tells = tellsSection();
  let living: Living | null = null;
  let gone = false;
  ctx.loadSample().then(book => {
    if (gone) return;
    living = livingMap(ctx, book, figure, before);
    swap(figure, living.el);
    tells.count(book);
    figure.removeAttribute('aria-busy');
    living.start();
  }, () => {
    figure.removeAttribute('aria-busy');
    swap(figure, h('p', { class: 'figure-note' }, 'The sample map could not be loaded.'));
    tells.count(null);
  });

  return {
    title: 'A map of your lifting',
    main: [
      h('div', { class: 'landing' },
        h('div', { class: 'landing-text' },
          notice && h('p', { class: 'notice', role: 'status' }, NOTICES[notice]),
          notice === 'unfinished' && button('Try again', () => void ctx.disconnect(), { class: 'btn notice-again' }),
          heading('A map of how far each lift has reached.'),
          h('p', { class: 'landing-lede' }, LEDE),
          h('div', { class: 'row' }, open === false ? sample(true) : [connect(), sample(false)])),
        figure,
        h('div', { class: 'landing-more' },
          open === false
            ? notice !== 'closed' && notice !== 'ended' && h('p', { class: 'small-print' }, offline ? 'This device is offline.' : 'Connecting a Hevy account is not open yet. The sample shows every map.')
            : h('p', { class: 'small-print' }, 'Reads your sessions and changes nothing. They pass through our host, Vercel, and are saved only in this browser. ', h('a', { href: '/privacy' }, 'Privacy notice')))),
      tells.el,
      h('section', { class: 'cartouche', 'aria-labelledby': 'before' },
        h('h2', { id: 'before' }, 'Before you connect'),
        h('dl', {}, FACTS.map(([term, text]) => h('div', {}, h('dt', {}, term), h('dd', {}, text)))),
        h('p', { class: 'cartouche-foot' }, h('a', { href: '/privacy' }, 'Privacy notice'), h('a', { href: '/how' }, 'How it works'), h('a', { href: '/data' }, 'How to stop and delete'))),
    ],
    destroy() {
      gone = true;
      living?.destroy();
      // Only a page built again at once takes it over. A later visit starts anew.
      queueMicrotask(() => { kept = null; });
    },
  };
}
