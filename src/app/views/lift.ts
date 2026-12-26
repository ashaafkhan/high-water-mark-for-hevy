import { engine } from '../adapters/engine';
import { insights } from '../adapters/insights';
import type { Book } from '../book';
import { backWords } from '../breaks';
import { createChart, fullestKey, keepRoom, legendOf, shortKeyOf, updateLegend, updateShortKey, type Scene } from '../chart';
import type { Context, View } from '../context';
import { button, h, name, swap } from '../dom';
import { count, date, dayOf, plural, weight } from '../format';
import { awayCaption, heading, hiddenNote, hideSet, howToRead, steppers, typoNote, undoNote } from '../parts';
import { createLastLine } from '../last-line';
import { lastTime, startingSpot } from '../last-time';
import { openPicker } from '../picker';
import { posterButton } from '../poster-button';
import { createSummary } from '../summary';
import { createTimeline, momentOf } from '../timeline';
import { justPast, liftNow, momentWords, spotNote, stateWords, windowWords } from '../words';
import type { Corner } from '../../types';
import { allHiddenView, emptyView, missingView } from './states';

/** What was picked, kept while the view is built again after a change of units or a hidden set. */
let recall: { key: string; selected: Corner | null } | null = null;

/** Where the map and the words stand side by side, as in maps.css. Everywhere else the page is one column. */
const SIDE_BY_SIDE = '(min-width: 900px), (min-width: 640px) and (max-height: 460px)';

const LAND = { tide: 'Matched lately', foreshore: 'Reached before, not lately', dry: 'Never done' };

export function liftView(ctx: Context, book: Book): View {
  if (book.sessions.length === 0) return emptyView(ctx);
  const address = ctx.route.id ?? '';
  const lift = book.liftAt(address);
  if (!lift) {
    const gone = book.hiddenLiftAt(address);
    return gone ? allHiddenView(ctx, book, gone) : missingView(ctx, 'No lift at this address', book.sample ? 'The sample has no lift at this address. The address may be mistyped.' : 'It may have been renamed or deleted in Hevy.');
  }
  const { units } = ctx.prefs;
  if (recall?.key !== lift.key) recall = null;
  let selected = recall?.selected ?? null;

  const state = h('div', { class: 'state' });
  const reading = h('div', { class: 'reading-line' });
  const details = h('div', { class: 'spot' });
  const spotStatus = h('p', { class: 'vh', role: 'status' });
  const chart = createChart(book, pick, true);
  const mostReps = Math.max(...lift.marks.map(m => Math.floor(m.reps))) + 1;
  const scene = (t: number): Scene => ({ lift, t, units, selected });
  const look = h('div', { class: 'look-up' });

  function pick(next: Corner | null) {
    selected = next;
    recall = { key: lift!.key, selected };
    if (timeline?.playing) timeline.stop();
    if (timeline) timeline.show();
    else draw(moment(), true);
    const note = next && spotNote(lift!, next, moment(), book.now, units);
    // Ground never done says so in its own first line.
    spotStatus.textContent = note ? `${note.title}. ${note.land === 'dry' ? '' : `${LAND[note.land]}. `}${note.lines.join(' ')}` : 'Nothing picked.';
  }
  const controls = steppers(lift, mostReps, () => startingSpot(lift, lastTime(lift, moment()), book.suspects(lift)), pick, text => ctx.announce(text));

  let openSets = false;
  function drawSpot(t: number) {
    controls.set(selected, units);
    look.classList.toggle('picked', selected !== null);
    if (!selected) {
      swap(reading, h('p', {}, 'Tap a spot, or use the buttons, to see when it was first reached and with which set.'));
      swap(details);
      return;
    }
    const note = spotNote(lift!, selected, t, book.now, units);
    // For ground never done, the useful fact is the most done at that weight.
    const [first, ...others] = note.land === 'dry' ? note.lines.slice(1) : note.lines;
    swap(reading, h('p', { class: 'spot-title' }, h('strong', {}, note.title), h('span', {}, note.land === 'dry' ? note.short : LAND[note.land])), h('p', {}, first));
    const sets = note.here.length > 0 && h('details', { class: 'spot-sets', open: openSets },
      h('summary', {}, note.here.length === 1 ? 'Show the set logged here' : `Show the ${count(note.here.length)} sets logged here`),
      h('ul', {}, [...note.here].reverse().map(m => h('li', {},
        h('span', {}, date(m.t), m.type === 'dropset' ? ', drop set' : m.type === 'failure' ? ', to failure' : ''),
        button('Hide', () => hideSet(ctx, book, lift!.title, m), { class: 'link', 'aria-label': `Hide the set of ${date(m.t)}` })))));
    if (sets) sets.addEventListener('toggle', () => { openSets = sets.open; });
    swap(details, others.length > 0 && h('p', {}, others.join(' ')), sets,
      button('Clear', () => { openSets = false; pick(null); controls.focus(); }, { class: 'link' }));
  }

  const table = h('details', { class: 'fold' }, h('summary', {}, 'The map as a table'), h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'The map as a table' }));
  function drawTable(t: number) {
    if (!table.open) return;
    const edge = engine.edgeAt(lift!, t);
    const tide = engine.tideAt(lift!, t, insights.tideWindow(lift!, t));
    const most = (corners: Corner[], kg: number) => corners.find(c => c.kg >= kg)?.reps;
    swap(table.lastElementChild!, h('table', {},
      h('caption', {}, `Most reps ever done at each weight or heavier, by ${date(t)}`),
      h('thead', {}, h('tr', {}, ['Weight', 'Most reps', 'First reached', `Most reps in the last ${insights.tideWindow(lift!, t)} days`].map(text => h('th', { scope: 'col' }, text)))),
      h('tbody', {}, lift!.weights.map(kg => {
        const reps = most(edge, kg);
        const first = reps === undefined ? null : engine.firstReached(lift!, kg, reps, t);
        return h('tr', {}, h('th', { scope: 'row' }, weight(kg, units)), h('td', {}, reps ?? 'none'), h('td', {}, first ? date(first.mark.t) : ''), h('td', {}, most(tide, kg) ?? 'none'));
      }))));
  }
  table.addEventListener('toggle', () => drawTable(moment()));

  const steps = justPast(lift, units);
  const past = h('section', { class: 'past' },
    h('h2', {}, 'Just past the mark'),
    h('p', { class: 'soft' }, steps.length > 0 ? 'Never done yet. Each is one rep more than the most so far at that weight or heavier, the ones closest to the latest sets first.' : 'The latest sets were well inside the mark.'),
    steps.length > 0 && h('ul', {}, steps.map(({ spot, title, fact }) => h('li', {}, button([h('strong', {}, title), h('span', {}, fact)], () => pick(spot))))));

  const summary = createSummary(book, lift, units, true);
  const lastLine = createLastLine(book, lift, units);
  const key = shortKeyOf(book, scene(book.now), chart.counts);
  const notes = legendOf(book, scene(book.now), chart.counts);
  const drawKeys = (t: number) => { updateShortKey(key, book, scene(t), chart.counts); updateLegend(notes, book, scene(t), chart.counts); };
  const reserveKey = keepRoom(key, () => fullestKey(book, scene(book.now), chart.counts));
  const windowNote = h('p');
  let driven = false;
  let shown = '';
  function draw(t: number, resting: boolean) {
    // While the map plays itself, only the words follow it.
    if (resting || !driven) chart.update(scene(t));
    const now = liftNow(lift!, book.coast, t);
    // A day changes the words, and so does a set landing in the middle of one.
    const changes = [dayOf(t), now.lastDone, now.covered, now.reached].join();
    if (resting || changes !== shown) {
      shown = changes;
      swap(state, stateWords(now, lift!, t, book.now, units, backWords(lift!, book.breaks, t), true).map(line => h('p', {}, line)));
      lastLine.show(t, resting);
      summary.show(t, now);
      drawSpot(t);
      drawKeys(t);
      windowNote.textContent = now.lastDone === null ? '' : windowWords(now);
      // The list looks at the whole history, so it belongs to the end of the timeline only.
      past.hidden = dayOf(t) < dayOf(book.now) || now.state === 'retired';
    }
    if (resting) drawTable(t);
    if (selected) {
      const note = spotNote(lift!, selected, t, book.now, units);
      return { caption: `${note.title}: ${note.short[0]!.toLowerCase()}${note.short.slice(1)}`, away: false };
    }
    const away = awayCaption(book, t);
    if (away) return away;
    return { caption: momentWords(lift!, now, t, book.now), away: false };
  }

  const timeline = book.hasTimeline ? createTimeline({
    book, lift, subject: lift.title, on: ctx.route.on, draw,
    async run(from, to, ms, onTick) {
      driven = true;
      await chart.replay(from, to, ms, onTick);
      driven = false;
    },
    remember: on => ctx.remember(on),
    announce: text => ctx.announce(text),
  }) : null;
  const moment = () => timeline?.t ?? momentOf(book, ctx.route.on);
  chart.onCounts(() => { reserveKey(); drawKeys(moment()); });

  const title = heading(name(lift.title));
  title.title = lift.title;
  const wholeName = button('Show the whole name', () => {
    title.classList.add('whole');
    wholeName.remove();
    title.focus();
  }, { class: 'link', hidden: true });
  const map = h('div', { class: 'one-map' }, summary.el, chart.canvas, key);
  const side = h('div', { class: 'one-side' },
    undoNote(ctx, book),
    hiddenNote(book, lift),
    book.suspects(lift).map(m => typoNote(ctx, book, lift, m)),
    past,
    state,
    posterButton(ctx, book, lift, moment));
  look.append(reading, controls.el, details, spotStatus);
  // In one column the buttons come right after the map, otherwise they are in the column beside it. They move in the document, so that Tab and screen readers meet them where they are seen.
  const beside = matchMedia(SIDE_BY_SIDE);
  const place = () => {
    const focused = look.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    if (beside.matches) {
      side.prepend(look);
      look.prepend(reading);
    } else {
      key.before(look);
      look.prepend(controls.el);
    }
    focused?.focus({ preventScroll: true });
  };
  place();

  /**
   * The height the map can have with the buttons below it still above the timeline. The answer stands above it too while that leaves a map
   * of 280 px. Otherwise the map takes that room, so that the answer starts below the timeline's edge and is never cut through.
   */
  const top = h('div', { class: 'one-top' });
  const fit = () => {
    if (chart.canvas.clientWidth === 0) return;
    const strip = parseFloat(document.documentElement.style.getPropertyValue('--strip')) || 0;
    const from = chart.canvas.getBoundingClientRect().top + scrollY;
    const free = Math.floor(innerHeight - strip - from - controls.el.offsetHeight);
    const answer = Math.ceil(parseFloat(getComputedStyle(reading).minHeight)) + 6;
    const wanted = Math.min(Math.max(Math.min(free, 280), free - answer), Math.max(200, innerHeight - 484));
    map.style.setProperty('--room', `${free - wanted < answer ? free : wanted}px`);
  };
  const above = new ResizeObserver(fit);
  above.observe(top);
  above.observe(summary.el);
  addEventListener('resize', fit);
  beside.addEventListener('change', place);

  top.append(
    h('div', { class: 'one-head' }, title, h('div', { class: 'one-tools' },
      book.coast.lifts.length > 1 && button('Change lift', () => openPicker(book, lift), { class: 'link change' }), wholeName)),
    lastLine.el);

  const gaps = book.breaks.filter(b => !b.ongoing && dayOf(b.to) >= dayOf(lift.firstT)).reverse();
  return {
    // Browsers list page titles in their history, which outlives a disconnect.
    title: book.sample ? lift.title : 'One lift',
    lift,
    main: [h('div', { class: 'one' },
      top,
      map,
      side,
      h('div', { class: 'one-below' },
        howToRead(book, { window: windowNote, notes, timeline: timeline !== null }),
        timeline && gaps.length > 0 && h('section', { class: 'breaks' },
          h('h2', {}, 'Breaks in training'),
          h('p', { class: 'soft' }, 'Every gap of 14 days or more between two sessions, whatever was in them. Pick one to watch it.'),
          h('ul', {}, gaps.map(b => h('li', {}, button(
            [h('strong', {}, plural(b.days, 'day')), h('span', {}, `${date(b.from)} to ${date(b.to)}`)],
            () => {
              timeline.playBreak(b);
              chart.canvas.scrollIntoView({ block: 'nearest' });
            }))))),
        table),
    )],
    strip: timeline?.el,
    shown() {
      if (timeline) timeline.show();
      else draw(moment(), true);
      // Only narrow screens cut a name short.
      wholeName.hidden = getComputedStyle(title).webkitLineClamp === 'none' || title.scrollHeight <= title.clientHeight + 2;
      fit();
    },
    busy: () => timeline?.playing ?? false,
    destroy() {
      beside.removeEventListener('change', place);
      removeEventListener('resize', fit);
      above.disconnect();
      lastLine.destroy();
      timeline?.destroy();
      chart.destroy();
    },
  };
}
