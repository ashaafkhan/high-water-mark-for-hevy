import { engine } from '../adapters/engine';
import { insights } from '../adapters/insights';
import type { Book } from '../book';
import { createChart, legendOf, shortKeyOf, updateLegend, updateShortKey, type Scene } from '../chart';
import type { Context, View } from '../context';
import { button, h, name, swap } from '../dom';
import { count, date, dayOf, plural, weight } from '../format';
import { awayCaption, heading, hideSet, steppers, typoNote, undoNote } from '../parts';
import { openPicker } from '../picker';
import { posterButton } from '../poster-button';
import { createTimeline, momentOf } from '../timeline';
import { justPast, liftNow, share, spotNote, stateWords, windowWords } from '../words';
import type { Corner } from '../../types';
import { allHiddenView, emptyView, missingView } from './states';

/** What was picked, kept while the view is built again after a change of units or a hidden set. */
let recall: { key: string; selected: Corner | null } | null = null;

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
  const controls = steppers(lift, mostReps, () => engine.edgeAt(lift, moment()).at(-1) ?? { kg: lift.weights[0]!, reps: 1 }, pick, text => ctx.announce(text));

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

  const key = shortKeyOf(book, scene(book.now), chart.counts);
  const notes = legendOf(book, scene(book.now), chart.counts);
  const drawKeys = (t: number) => { updateShortKey(key, book, scene(t), chart.counts); updateLegend(notes, book, scene(t), chart.counts); };
  /** Room for the fullest key, so that on a wide screen the map above it keeps its height in a replay. */
  function reserveKey() {
    const now = [...key.childNodes];
    key.style.removeProperty('--key-room');
    swap(key, [...shortKeyOf(book, { ...scene(book.now), dated: true }, chart.counts, true).childNodes]);
    const room = key.offsetHeight;
    swap(key, now);
    key.style.setProperty('--key-room', `${room}px`);
  }
  let keyWidth = 0;
  new ResizeObserver(() => {
    if (key.clientWidth === keyWidth) return;
    keyWidth = key.clientWidth;
    reserveKey();
  }).observe(key);
  void document.fonts?.ready.then(reserveKey);
  const windowNote = h('p', { class: 'soft' });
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
      swap(state, stateWords(now, lift!, t, book.now, units).map(line => h('p', {}, line)));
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
    const caption = now.lastDone === null ? 'Not logged yet'
      : now.state === 'retired' ? 'Retired by this date'
      : now.covered === 0 ? `Not done in the last ${now.window} days`
      : dayOf(t) >= dayOf(book.now) ? `High-water mark last moved ${date(lift!.events.at(-1)!.t)}`
      : `${share(now.covered, now.reached)} combination${now.reached === 1 ? '' : 's'} matched lately`;
    return { caption: caption[0]!.toUpperCase() + caption.slice(1), away: false };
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
  look.append(reading, controls.el, details, spotStatus);

  const gaps = book.breaks.filter(b => !b.ongoing && dayOf(b.to) >= dayOf(lift.firstT)).reverse();
  return {
    // Browsers list page titles in their history, which outlives a disconnect.
    title: book.sample ? lift.title : 'One lift',
    lift,
    main: [h('div', { class: 'one' },
      h('div', { class: 'one-head' },
        title, wholeName,
        book.coast.lifts.length > 1 && button('Change lift', () => openPicker(book, lift), { class: 'link change' })),
      h('div', { class: 'one-map' }, chart.canvas, key),
      h('div', { class: 'one-side' },
        look,
        undoNote(ctx, book),
        book.suspects(lift).map(m => typoNote(ctx, book, lift.title, m)),
        past,
        state,
        posterButton(ctx, book, lift, moment)),
      h('div', { class: 'one-below' },
        timeline && gaps.length > 0 && h('section', { class: 'breaks' },
          h('h2', {}, 'Breaks in training'),
          h('p', { class: 'soft' }, 'Every gap of 14 days or more between two sessions, whatever was in them. Pick one to watch it.'),
          h('ul', {}, gaps.map(b => h('li', {}, button(
            [h('strong', {}, plural(b.days, 'day')), h('span', {}, `${date(b.from)} to ${date(b.to)}`)],
            () => {
              timeline.playBreak(b);
              chart.canvas.scrollIntoView({ block: 'nearest' });
            }))))),
        h('details', { class: 'fold' }, h('summary', {}, 'More about the map'), notes, windowNote),
        table),
    )],
    strip: timeline?.el,
    shown() {
      if (timeline) timeline.show();
      else draw(moment(), true);
      // Only narrow screens cut a name short.
      wholeName.hidden = getComputedStyle(title).webkitLineClamp === 'none' || title.scrollHeight <= title.clientHeight + 2;
    },
    busy: () => timeline?.playing ?? false,
    destroy() {
      timeline?.destroy();
      chart.destroy();
    },
  };
}
