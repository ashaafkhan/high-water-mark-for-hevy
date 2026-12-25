import { engine } from '../adapters/engine';
import { insights } from '../adapters/insights';
import type { Book } from '../book';
import { shortKey, SmallMaps, type KeyColour } from '../chart';
import { createCoastline } from '../coastline';
import type { Context, View } from '../context';
import { button, h, name, swap } from '../dom';
import { date, dayOf, endOfDay, isoDay, list, plural, setText } from '../format';
import { awayCaption, heading, liftHref, notMapped } from '../parts';
import { openPicker } from '../picker';
import { posterButton } from '../poster-button';
import { createTimeline } from '../timeline';
import { breakAt, captionWords, coastCaption, coastWords, groundTaken, heaviestWords, leadLift, liftNow, tileWords } from '../words';
import type { Lift } from '../../types';
import { emptyView, unmappableView } from './states';

/** Past this many stretches the names no longer fit along the shore. */
const MOST_ON_COAST = 24;
const MOST_ON_PHONE = 12;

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

/** The latest new ground, if the lift that took it is in the picture. The same set that leads that session's page. */
function latestGround(book: Book, drawn: Lift[]) {
  const id = insights.latestNewGround(book.workouts, book.coast);
  const report = id && engine.sessionReport(book.coast, book.workouts, id);
  const lead = report && insights.lead(report, book.coast);
  const lift = lead && lead.kind === 'new-ground' ? leadLift(lead, book.coast) : null;
  return lead && lead.kind === 'new-ground' && lift && drawn.includes(lift) ? { lift, set: lead.set } : null;
}

export function liftsView(ctx: Context, book: Book): View {
  const { lifts } = book.coast;
  if (book.sessions.length === 0) return emptyView(ctx);
  if (lifts.length === 0) return unmappableView(book);
  const { units } = ctx.prefs;

  const title = heading();
  const lately = h('p', { class: 'lately' });
  const words = h('div', { class: 'head-words' }, title, lately);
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
  const inUse = groups.filter(g => g.id !== 'retired').flatMap(g => g.lifts);
  const most = matchMedia('(max-width: 599px)').matches ? MOST_ON_PHONE : MOST_ON_COAST;
  const along = (inUse.length > 0 ? inUse : lifts).slice(0, most);
  const hrefAt = (lift: Lift, t: number) => liftHref(book, lift, dayOf(t) === dayOf(book.now) ? undefined : isoDay(t));
  const coast = createCoastline(book, along, units, hrefAt);

  const sections = groups.map(g => {
    const list = h('ul', {}, g.lifts.map(tile));
    // With other maps to look at, the long tail of retired lifts waits behind one line.
    const folded = g.id === 'retired' && inUse.length > 0;
    const swatch = g.id === 'retired' && h('span', { class: 'key retired-swatch', 'aria-hidden': 'true' }, h('span', { class: 'swatch' }));
    return h('section', { class: `tiles tiles-${g.id}` },
      (groups.length > 1 || g.id !== 'current') && h('div', { class: 'tiles-head' }, h('h2', {}, g.title, swatch), g.text && h('p', {}, g.text)),
      folded ? h('details', { class: 'fold' }, h('summary', {}, `Show ${plural(g.lifts.length, 'retired lift')}`), list) : list);
  });

  const key = shortKey([]);
  let keyed = '';
  function keyItems(shore: boolean, water: boolean, ground: boolean, retired: boolean) {
    const items: ([KeyColour, string] | false)[] = [
      ['ink', 'Inside the line: every weight and rep count matched or beaten'], water && ['water', 'Matched lately'], shore && ['shore', 'Reached before, not lately'],
      retired && ['retired', 'Retired'], ['land', 'Never done'], ground && ['accent', 'New ground, the last time that lift was done'],
    ];
    return [...shortKey(items.filter(i => i !== false).map(([colour, text]) => ({ colour, text }))).childNodes];
  }
  function drawKey(shore: boolean, water: boolean, ground: boolean, retired: boolean) {
    const now = [shore, water, ground, retired].join();
    if (now === keyed) return;
    keyed = now;
    swap(key, keyItems(shore, water, ground, retired));
  }

  const news = latestGround(book, along);
  const drawn = new Set(along);
  /** The end of the timeline gets the news. Any other date gets a count of the lifts in the picture. */
  function headline(t: number, count: string): (Node | string)[] {
    return news && dayOf(t) === dayOf(book.now) ? ['Latest new ground: ', name(news.lift.title), `, ${setText(news.set, units)}${news.set.type === 'dropset' ? ', a drop set' : ''}.`] : [count];
  }
  /** Room for the longest words this page will show, so that the picture below never moves in a replay. */
  function reserve() {
    const now = [title, lately].map(el => [...el.childNodes]);
    words.style.minHeight = '';
    const long = 'Lately means the last 14 to 28 days, depending on how often the lift is trained.';
    const last = date(book.coast.lastT);
    const heights = [headline(book.now, ''), `Last session ${last}. Every mark stands.`, `${along.length} of these ${along.length} lifts were done lately.`].map(text => {
      swap(title, text);
      lately.textContent = `${news && Array.isArray(text) ? `First done on ${last}. ` : ''}${long}`;
      return words.offsetHeight;
    });
    swap(title, now[0]!);
    swap(lately, now[1]!);
    words.style.minHeight = `${Math.max(...heights)}px`;
    // On narrow screens the key sits above the picture too, so it keeps the room of its fullest state.
    const items = [...key.childNodes];
    key.style.minHeight = '';
    swap(key, keyItems(true, true, true, true));
    const fullest = key.offsetHeight;
    swap(key, items);
    key.style.minHeight = `${fullest}px`;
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
    let wet = 0;
    let retired = false;
    let shore = false;
    let ground = false;
    const windows: number[] = [];
    for (const { lift, fact, heaviest, ground: taken, words, link } of tiles) {
      const text = captionWords(lift, t);
      if (fact.textContent !== text) fact.textContent = text;
      if (resting) link.href = hrefAt(lift, t);
      const now = liftNow(lift, book.coast, t);
      const most = heaviestWords(lift, t, units);
      if (heaviest.textContent !== most) heaviest.textContent = most;
      const fresh = groundTaken(lift, now, t).slice(0, 2);
      const news = fresh.length > 0 ? `New ground: ${list(fresh.map(c => setText(c, units)))}` : '';
      if (taken.textContent !== news) taken.textContent = news;
      if (resting) words.textContent = tileWords(lift, now, t, units);
      if (now.lastDone === null || !drawn.has(lift)) continue;
      logged++;
      if (now.state === 'retired') { retired = true; continue; }
      if (now.covered < now.reached) shore = true;
      if (now.covered > 0) {
        wet++;
        windows.push(now.window);
        if (fresh.length > 0) ground = true;
      }
    }
    const away = breakAt(book.breaks, t) !== null;
    const counted = coastWords({ drawn: along.length, logged, lately: wet, lastSession: book.lastSession(t), away, only: along[0]!.title.trim() || 'Untitled' });
    const line = headline(t, counted);
    const text = line.map(part => (typeof part === 'string' ? part : part.textContent)).join('');
    if (title.textContent !== text) swap(title, line);
    const [short, long] = [Math.min(...windows), Math.max(...windows)];
    const taken = news && line.length > 1 ? `First done on ${date(news.set.t)}. ` : '';
    lately.textContent = `${taken}${windows.length === 0 ? `As of ${date(t)}.` : `Lately means the last ${short === long ? long : `${short} to ${long}`} days${short === long ? '' : ', depending on how often the lift is trained'}.`}`;
    drawKey(shore, wet > 0, ground, retired);
    caption = awayCaption(book, t) ?? { caption: counted.replace(/\.$/, ''), away: false };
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
        key, coast.el,
        h('div', { class: 'coast-foot' },
          h('p', { class: 'soft' }, `${coastCaption(along.length, inUse.length, lifts.length - inUse.length, book.now)} Pick a stretch to open its lift, or choose it from the list below.`),
          lifts.length > 6 && button('Find a lift', () => openPicker(book, null), { class: 'btn' }))),
      ...sections,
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
