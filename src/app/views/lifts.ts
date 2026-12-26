import { insights } from '../adapters/insights';
import type { Book } from '../book';
import { calledStory, calledWords, cardDate, inOrder, LIFT_ORDERS, type LiftOrder } from '../called';
import { keepRoom, shortKey, SmallMaps, type KeyItem } from '../chart';
import { createCoastline } from '../coastline';
import type { Context, View } from '../context';
import { button, h, name, swap } from '../dom';
import { date, dayOf, endOfDay, isoDay, plural } from '../format';
import { awayCaption, groundLine, heading, latestGround, liftHref, notMapped } from '../parts';
import { openPicker } from '../picker';
import { posterButton } from '../poster-button';
import { quietSessions, quietWords } from '../records';
import { createTimeline } from '../timeline';
import { breakAt, breakWords, captionWords, cardWords, coastCaption, coastRule, coastWindow, coastWords, groundTaken, isLevel, levelWords, liftNow, tileWords } from '../words';
import type { Lift } from '../../types';
import { emptyView, unmappableView } from './states';

/** Past this many stretches the names no longer fit along the shore. */
const MOST_ON_COAST = 24;
const MOST_ON_PHONE = 12;
/** With fewer sessions of new ground than this there is nothing to tell yet. */
const LEAST_SESSIONS = 5;

/** How the cards in use are ordered. It holds for this visit only, so it is neither stored nor in the address. */
let order: LiftOrder = 'trained';

/** Where each lift stands at the end of the timeline. The order stays put while the timeline moves, so nothing jumps. */
function groupsOf(book: Book): { id: string; title: string; text: string; lifts: Lift[] }[] {
  const by = (...states: string[]) => book.coast.lifts.filter(l => states.includes(insights.liftState(l, book.coast, book.now)));
  const as = `as of ${date(book.now)}`;
  return [
    { id: 'current', title: 'In use', text: '', lifts: by('active', 'resting') },
    { id: 'charting', title: 'Still charting', text: `Trained on fewer than 3 days, ${as}.`, lifts: by('charting') },
    { id: 'retired', title: 'Retired', text: `Not done for 60 days or more while training went on, ${as}. The maps say nothing about what could be lifted now.`, lifts: by('retired') },
  ].filter(g => g.lifts.length > 0);
}

/** New ground that was no best for weight, set volume or estimated max. Null when there is too little to tell, and in the sample, where the start page tells it. */
function storyOf(book: Book): HTMLElement | null {
  if (book.sample) return null;
  const found = quietSessions(book);
  const words = quietWords(found, LEAST_SESSIONS);
  if (!words || !found.latestId) return null;
  return h('section', { class: 'story' },
    h('h2', {}, 'New ground that is easy to miss'),
    h('p', {}, words, ' Latest example: ', h('a', { href: book.sessionHref(found.latestId) }, date(Date.parse(book.workout(found.latestId)!.start))), '.'));
}

/** What the colours and signs of the coastline mean, at one moment. `lately` is empty when nothing is blue. The first two are all it takes to start. */
interface CoastKey { lately: string; shore: boolean; retired: boolean; ground: boolean; sets: boolean }
const keyOf = (items: (KeyItem | '' | false)[]) => shortKey(items.filter((item): item is KeyItem => Boolean(item)));
function coastKeys({ lately, shore, retired, ground, sets }: CoastKey): [HTMLElement, HTMLElement] {
  return [keyOf([
    sets && { kind: 'line', colour: 'ink', text: 'Best so far' },
    lately && { kind: 'fill', colour: 'water', text: lately },
  ]), keyOf([
    shore && { kind: 'fill', colour: 'shore', text: 'Before, not lately' },
    { kind: 'fill', colour: 'land', text: 'Never done' },
    retired && { kind: 'fill', colour: 'retired', text: 'Retired' },
    ground && { kind: 'fill', colour: 'accent', text: 'New ground, last time' },
    sets && { kind: 'dot', colour: 'ink', text: 'A logged set' },
  ])];
}
const FULLEST: CoastKey = { lately: coastWindow([14, 28]), shore: true, retired: true, ground: true, sets: true };

export function liftsView(ctx: Context, book: Book): View {
  const { lifts } = book.coast;
  if (book.sessions.length === 0) return emptyView(ctx);
  if (lifts.length === 0) return unmappableView(book);
  const { units } = ctx.prefs;

  const title = heading();
  const latest = h('p', { class: 'latest' });
  const level = h('p', { class: 'level' });
  const words = h('div', { class: 'head-words' }, title, level, latest);
  const small = new SmallMaps(book, units, book.now);
  const tiles: { lift: Lift; fact: HTMLElement; heaviest: HTMLElement; ground: HTMLElement; words: HTMLElement; link: HTMLAnchorElement }[] = [];

  const tile = (lift: Lift) => {
    const fact = h('span', { class: 'tile-fact' });
    const heaviest = h('span', { class: 'tile-fact' });
    const ground = h('span', { class: 'tile-ground' });
    const words = h('span', { class: 'vh' });
    const link = h('a', { href: liftHref(book, lift) }, small.add(lift), h('span', { class: 'tile-name', title: lift.title }, name(lift.title)), ' ', fact, ' ', heaviest, ' ', ground, words,
      book.suspects(lift).length > 0 && h('span', { class: 'tile-flag' }, 'Possible typo'));
    tiles.push({ lift, fact, heaviest, ground, words, link });
    return h('li', { class: 'tile' }, link);
  };
  const groups = groupsOf(book);
  const current = groups.find(g => g.id === 'current')?.lifts ?? [];
  const called = calledStory(current, book.now);
  /** Without the control there is one order only, whatever was chosen for another history. */
  const by = (): LiftOrder => (called ? order : 'trained');
  const inUse = groups.filter(g => g.id !== 'retired').flatMap(g => g.lifts);
  const most = matchMedia('(max-width: 599px)').matches ? MOST_ON_PHONE : MOST_ON_COAST;
  /** The lifts the words are about. The picture may have room for only some of them. */
  const told = inUse.length > 0 ? inUse : lifts;
  const along = told.slice(0, most);
  const hrefAt = (lift: Lift, t: number) => liftHref(book, lift, dayOf(t) === dayOf(book.now) ? undefined : isoDay(t));
  const coast = createCoastline(book, along, units, hrefAt);
  latest.before(h('p', { class: 'rule' }, coastRule(along.length, told.length)));

  const sections = groups.map(g => {
    // The end of the timeline decides the order, so the cards stay where they are in a replay.
    const list = h('ul', {}, (g.id === 'current' ? inOrder(current, by(), book.now) : g.lifts).map(tile));
    // With other maps to look at, the long tail of retired lifts waits behind one line.
    const folded = g.id === 'retired' && inUse.length > 0;
    const swatch = g.id === 'retired' && h('span', { class: 'key retired-swatch', 'aria-hidden': 'true' }, h('span', { class: 'swatch' }));
    return h('section', { class: `tiles tiles-${g.id}` },
      (groups.length > 1 || g.id !== 'current') && h('div', { class: 'tiles-head' }, h('h2', {}, g.title, swatch), g.text && h('p', {}, g.text)),
      g.id === 'current' && calledHead(list),
      folded ? h('details', { class: 'fold' }, h('summary', {}, `Show ${plural(g.lifts.length, 'retired lift')}`), list) : list);
  });

  /** What moved lately, what has not for longest, and the order of the cards below. */
  function calledHead(cards: HTMLElement): HTMLElement | null {
    if (!called) return null;
    const { count, longest } = calledWords(called);
    const pick = (id: LiftOrder, said: string) => {
      order = id;
      // The same cards move, so their maps stay drawn.
      const cardOf = new Map(tiles.map(({ lift, link }) => [lift, link.parentElement!]));
      cards.append(...inOrder(current, id, book.now).map(lift => cardOf.get(lift)!));
      shownDay = NaN;
      draw(timeline?.t ?? book.now, !timeline?.playing);
      ctx.announce(said);
    };
    return h('div', { class: 'called' },
      h('p', {}, count, longest && [' ', longest.before, name(longest.lift.title), longest.after]),
      h('div', { class: 'order', role: 'radiogroup', 'aria-labelledby': 'order-label' }, h('span', { id: 'order-label' }, 'Order'),
        LIFT_ORDERS.map(({ id, label, said }) => h('label', {},
          h('input', { type: 'radio', name: 'order', value: id, checked: id === order, onchange: () => pick(id, said) }), h('span', {}, label)))));
  }

  const keys = [shortKey([]), shortKey([])] as const;
  const rooms = keys.map((key, i) => keepRoom(key, () => coastKeys(FULLEST)[i]!));
  let keyed = '';
  function drawKey(state: CoastKey) {
    const now = Object.values(state).join();
    if (now === keyed) return;
    keyed = now;
    coastKeys(state).forEach((next, i) => swap(keys[i]!, [...next.childNodes]));
  }

  const story = storyOf(book);
  const ground = latestGround(book);
  const news = ground && told.includes(ground.lift) ? ground : null;
  const drawn = new Set(along);
  const counted = new Set(told);
  const only = told[0]!.title.trim() || 'Untitled';
  /** The news at the end of the timeline, and in a break the last session. */
  function latestWords(t: number, logged: number): (Node | string)[] {
    if (news && dayOf(t) === dayOf(book.now)) return groundLine(news, units);
    const last = logged > 0 && breakAt(book.breaks, t) ? book.lastSession(t) : null;
    return last === null ? [] : [breakWords(last, along.length)];
  }
  /** The most room these texts take in one paragraph. */
  function tallest(el: HTMLElement, texts: (Node | string)[][]): number {
    const now = [...el.childNodes];
    el.style.minHeight = '';
    const heights = texts.map(text => { swap(el, text); return el.getBoundingClientRect().height; });
    swap(el, now);
    return Math.max(...heights);
  }
  /** Room for the longest words this page will show, so that the picture below never moves in a replay. */
  function reserve() {
    const n = told.length;
    const counts = [0, Math.max(0, n - 1), n].map(lately => ({ lifts: n, logged: n, lately, only }));
    title.style.minHeight = `${tallest(title, [...counts, { lifts: n, logged: 0, lately: 0, only }].map(now => [coastWords(now)]))}px`;
    level.style.minHeight = `${tallest(level, [0, Math.max(0, n - 1), n].map(level => [levelWords({ lifts: n, level, windows: [14, 28] })]))}px`;
    latest.style.minHeight = `${tallest(latest, [latestWords(book.now, n), book.breaks.length > 0 ? [breakWords(book.coast.lastT, along.length)] : []])}px`;
    for (const measure of rooms) measure();
  }
  let width = 0;
  const watcher = new ResizeObserver(() => {
    if (title.clientWidth === width) return;
    width = title.clientWidth;
    reserve();
  });

  let shownDay = NaN;
  let caption = { caption: '', away: false };
  function draw(at: number, resting: boolean) {
    // While it plays, each day is shown as it ended, so the words and the picture are always about the same sets.
    const t = resting ? at : Math.min(book.now, endOfDay(at));
    coast.show(t);
    small.show(t, resting);
    // The words belong to a day. Between two frames of the same day only the picture has to move.
    if (!resting && dayOf(t) === shownDay) return caption;
    shownDay = dayOf(t);
    let logged = 0;
    let lately = 0;
    let levels = 0;
    let retired = false;
    let shore = false;
    let ground = false;
    /** Of every lift that is counted, and of those with any blue in the picture. */
    const windows: number[] = [];
    const blue: number[] = [];
    for (const { lift, fact, heaviest, ground: taken, words, link } of tiles) {
      const dated = current.includes(lift);
      const text = dated ? cardDate(lift, by(), t) : captionWords(lift, t);
      if (fact.textContent !== text) fact.textContent = text;
      if (resting) link.href = hrefAt(lift, t);
      const now = liftNow(lift, book.coast, t);
      const card = cardWords(lift, now, t, units, dated && by() === 'ground');
      if (heaviest.textContent !== card.heaviest) heaviest.textContent = card.heaviest;
      if (taken.textContent !== card.ground) taken.textContent = card.ground;
      if (resting) words.textContent = tileWords(lift, now, t, units);
      if (now.lastDone === null || !counted.has(lift)) continue;
      logged++;
      if (now.lately) { lately++; windows.push(now.window); }
      if (isLevel(lift, now, t)) levels++;
      if (!drawn.has(lift)) continue;
      if (now.state === 'retired') { retired = true; continue; }
      if (now.covered < now.reached) shore = true;
      if (now.covered > 0) {
        blue.push(now.window);
        if (groundTaken(lift, now, t).length > 0) ground = true;
      }
    }
    const headline = coastWords({ lifts: told.length, logged, lately, only });
    if (title.textContent !== headline) title.textContent = headline;
    level.textContent = levelWords({ lifts: told.length, level: levels, windows });
    swap(latest, latestWords(t, logged));
    // It counts the whole history, so it belongs to the end of the timeline only.
    if (story) story.hidden = dayOf(t) < dayOf(book.now);
    drawKey({ lately: blue.length > 0 ? coastWindow(blue) : '', shore, retired, ground, sets: logged > 0 });
    caption = awayCaption(book, t) ?? { caption: `${plural(book.sessionsBy(t), 'session')} by this date`, away: false };
    return caption;
  }

  const timeline = book.hasTimeline
    ? createTimeline({ book, lift: null, subject: 'all lifts', on: ctx.route.on, draw, remember: on => ctx.remember(on), announce: text => ctx.announce(text) })
    : null;

  return {
    title: 'All lifts',
    main: [
      h('div', { class: 'page-head' }, words),
      h('div', { class: 'coast-frame' },
        keys[0], coast.el, keys[1],
        h('div', { class: 'coast-foot' },
          h('p', { class: 'soft' }, `${coastCaption(along.length, inUse.length, lifts.length - inUse.length, book.now)} Pick a stretch to open its lift, or choose it from the list below.`),
          lifts.length > 6 && button('Find a lift', () => openPicker(book, null), { class: 'btn' }))),
      ...sections,
      ...(story ? [story] : []),
      h('div', { class: 'page-line' }, posterButton(ctx, book, null, () => timeline?.t ?? book.now)),
      ...[notMapped(book, book.notMapped)].filter(el => el !== null),
    ],
    strip: timeline?.el,
    shown() {
      reserve();
      watcher.observe(title);
      void document.fonts?.ready.then(reserve);
      if (timeline) timeline.show();
      else draw(book.now, true);
    },
    busy: () => timeline?.playing ?? false,
    destroy() {
      watcher.disconnect();
      timeline?.destroy();
      coast.destroy();
      small.destroy();
    },
  };
}
