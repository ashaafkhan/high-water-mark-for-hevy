import { engine } from '../adapters/engine';
import { insights } from '../adapters/insights';
import type { Book } from '../book';
import { returnWords } from '../breaks';
import { createChart, legendOf, shortKeyOf, SmallMaps, updateLegend, updateShortKey } from '../chart';
import type { Context, View } from '../context';
import { h, name, swap } from '../dom';
import { date, dayOf, isoDay, list, plural, setText } from '../format';
import { groundLine, heading, howToRead, justPastLine, latestGround, liftHref, notMapped, typoNote, undoNote } from '../parts';
import { posterButton } from '../poster-button';
import { newGroundFact } from '../records';
import { hrefOf } from '../router';
import { cornerOf, leadLift, leadWords, liftNow, matchedMarks, setsText, spotNote, unmappedIn, whyNothing, windowWords } from '../words';
import type { Corner, Lift, Mark, SessionLift, SessionReport } from '../../types';
import { emptyView, missingView, sampleLink } from './states';

type Status = SessionLift['status'] | 'third-day';
/** Each group says its sentence once, so no row has to repeat it. */
const GROUPS: { status: Status; title: string; text: string; fact: string }[] = [
  { status: 'new-ground', title: 'New ground', text: 'At least one set that no earlier set had matched or beaten.', fact: 'Never done before' },
  { status: 'at-the-mark', title: 'Equalled a best', text: 'As many reps as had ever been done at that weight or heavier, and nothing heavier had been done for as many. On the map, a set on the high-water mark.', fact: 'Equalled' },
  { status: 'below', title: 'Within earlier bests', text: 'Every set had been matched or beaten before.', fact: 'Old best matched or beaten' },
  { status: 'third-day', title: 'Third day', text: 'New ground can be called the next time.', fact: '' },
  { status: 'still-charting', title: 'Still charting', text: 'Trained on fewer than 3 days by then.', fact: '' },
];

interface Entry { lift: Lift; line: SessionLift; marks: Mark[] }

function entriesOf(book: Book, report: SessionReport): Entry[] {
  return report.lifts.flatMap(line => {
    const lift = book.lift(line.key);
    return lift ? [{ lift, line, marks: lift.marks.filter(m => m.workoutId === report.workoutId) }] : [];
  });
}

/** On from a last session with nothing on a map: to the latest one that has, or to the sample when there is none. */
function wayOn(book: Book): HTMLElement {
  const mapped = new Set(book.coast.lifts.map(lift => lift.marks.at(-1)!.workoutId));
  const id = book.sessions.find(session => mapped.has(session));
  return id ? h('a', { href: book.sessionHref(id), class: 'btn' }, 'Open the latest session with a map') : sampleLink('See the sample');
}

export function sessionView(ctx: Context, book: Book): View {
  const opening = book.openingSession;
  if (opening === null) return emptyView(ctx);
  const id = ctx.route.id ?? opening;
  const at = book.sessions.indexOf(id);
  const workout = book.workout(id);
  const report = at >= 0 ? engine.sessionReport(book.coast, book.workouts, id) : null;
  if (!report || !workout) {
    return missingView(ctx, 'No session at this address', book.sample ? 'The sample has no session at this address. The address may be mistyped.' : 'It may have been deleted in Hevy.');
  }

  const { units } = ctx.prefs;
  const entries = entriesOf(book, report);
  const lead = insights.lead(report, book.coast);
  const words = leadWords(lead, report, book.coast, { units, clock: book.sample ? null : Date.now() });
  const leadKey = leadLift(lead, book.coast)?.key;
  const unmapped = unmappedIn(workout, new Set(entries.map(e => e.lift.key)));
  const detail = lead.kind === 'nothing-mapped' ? [whyNothing(unmapped.map(u => u.reason))] : words.detail;
  const leading = entries.find(e => e.lift.key === leadKey) ?? entries[0];
  const small = new SmallMaps(book, units, report.t);
  const on = at === 0 ? undefined : isoDay(report.t);

  const step = (label: string, index: number) => {
    const target = book.sessions[index];
    return target === undefined
      ? h('span', { class: 'nav-off', 'aria-hidden': 'true' }, label)
      : h('a', { href: book.sessionHref(target) }, label);
  };
  const latest = book.workout(book.sessions[0]!)!;
  const daysAgo = dayOf(Date.now()) - dayOf(report.t);
  /** For a session of today or yesterday the key can say "the last 14 days". */
  const when = book.sample || daysAgo > 1 ? 'dated' : 'recent';
  const isSampleOpening = book.sample && id === opening && at > 0;

  /** Only the visitor's last session leads on. An older one, opened by its address, is what was asked for. */
  const isOwnLast = !book.sample && at === 0;
  const ground = isOwnLast && lead.kind !== 'new-ground' ? latestGround(book) : null;

  const before = book.workout(book.sessions[at + 1] ?? '');
  const away = returnWords(book.breaks, report.t, before && Date.parse(before.start));
  const kicker = h('p', { class: 'kicker', title: workout.title }, date(report.t), ' ', h('span', { class: 'soft' }, name(workout.title)));

  const text = h('div', { class: 'lead-text' },
    // A long title is cut after two lines, and that must not take the words about the break with it.
    away ? h('div', { class: 'kicker-row' }, kicker, h('p', { class: 'soft' }, away)) : kicker,
    isSampleOpening && h('p', { class: 'why-this' }, 'The sample opens on its latest session with new ground.'),
    heading(words.lift !== null && [h('span', { class: 'h1-lift' }, name(words.lift)), h('span', { class: 'vh' }, ': ')], words.headline),
    h('div', { class: 'lead-lines' }, detail.map(line => [h('p', { class: 'lead-line' }, line), ' '])),
    isOwnLast && lead.kind === 'nothing-mapped' && h('p', { class: 'way-on' }, wayOn(book)));
  const more = h('div', { class: 'lead-more' },
    book.sessions.length > 1 && h('nav', { class: 'before-after', 'aria-label': 'Sessions' },
      step('Session before', at + 1),
      (at !== 1 || !isSampleOpening) && step('Session after', at - 1),
      (at > 1 || isSampleOpening) && h('a', { href: book.sessionHref(latest.id) }, `Latest session, ${date(Date.parse(latest.start))}`)),
    leading && 'set' in lead && posterButton(ctx, book, leading.lift, report.t, { workoutId: id, set: lead.set }),
    ground && h('p', {}, h('a', { href: book.sessionHref(ground.id), class: 'latest-ground' }, groundLine(ground, units))),
    leading && justPastLine(book, leading.lift, id, units));

  let figure: HTMLElement | null = null;
  let draw = () => {};
  let destroyChart = () => {};
  if (leading) {
    const { lift, marks } = leading;
    // The answer to a tap stands right above the map, where it can be seen on a small phone too. The rest of it is below.
    const today = () => [h('span', { class: 'vh' }, name(lift.title), '. '), `This session: ${setsText(marks, units)}`];
    const reading = h('p', { class: 'sets', role: 'status' }, today());
    const hint = () => ['Tap a spot to see when it was first reached, or ', h('a', { href: liftHref(book, lift, on), class: 'link inline' }, 'open this lift'), ' to look one up with buttons.'];
    const note = h('p', { class: 'figure-note' }, hint());
    let selected: Corner | null = 'set' in lead ? cornerOf(lift, lead.set) : null;
    const chart = createChart(book, spot => {
      selected = spot;
      draw();
      const found = spot && spotNote(lift, spot, report.t, book.now, units);
      swap(reading, found ? [h('strong', {}, `${found.title}. `), found.lines[0]] : today());
      swap(note, found ? found.lines.slice(1).join(' ') : hint());
    });
    const scene = () => ({ lift, t: report.t, units, selected, session: when } as const);
    const key = shortKeyOf(book, scene(), chart.counts);
    const legend = legendOf(book, scene(), chart.counts);
    const drawKeys = () => { updateShortKey(key, book, scene(), chart.counts); updateLegend(legend, book, scene(), chart.counts); };
    chart.onCounts(drawKeys);
    draw = () => chart.update(scene());
    destroyChart = () => chart.destroy();
    figure = h('figure', { class: 'lead-figure' },
      h('figcaption', {}, reading, h('a', { href: liftHref(book, lift, on), class: 'figure-link' }, 'Open this lift')),
      chart.canvas, key, note,
      howToRead(book, { window: h('p', {}, windowWords(liftNow(lift, book.coast, report.t))), notes: legend, timeline: false }));
  }

  /** The set or the old mark worth naming in this row, and only what is true of it. */
  const factOf = ({ lift, line }: Entry): string => {
    if (line.status === 'new-ground') return newGroundFact(lift, line.newCorners, report.workoutId, units);
    if (line.status === 'at-the-mark') return list(matchedMarks(lift, report).slice(0, 2).map(c => setText(c, units)));
    return line.status === 'below' && line.onceBest ? `${setText(line.onceBest.edgeSet, units)}, ${date(line.onceBest.date)}` : '';
  };
  const row = (entry: Entry, fact: string) => {
    const { lift, marks } = entry;
    const value = factOf(entry);
    const suspects = book.suspects(lift).filter(m => m.workoutId === report.workoutId);
    return h('li', {}, h('details', { class: 'log-row', 'data-keep': lift.key },
      h('summary', {},
        h('span', { class: 'log-name' }, name(lift.title)),
        h('span', { class: 'log-sets' }, setsText(marks, units), suspects.length > 0 && [' ', h('span', { class: 'tile-flag' }, 'Possible typo')]),
        h('span', { class: value ? 'log-fact' : 'log-fact none' }, value && h('span', { class: 'log-label' }, `${fact}: `), value)),
      h('div', { class: 'log-open' }, small.add(lift),
        h('div', {},
          h('p', {}, `Training day ${liftNow(lift, book.coast, report.t).days}${book.unweighted(lift) ? ' with weight' : ''} on this lift. The first was ${date(lift.firstT)}.`),
          justPastLine(book, lift, id, units),
          h('p', {}, h('a', { href: liftHref(book, lift, on), class: 'link' }, 'Open this map'))),
        suspects.map(m => typoNote(ctx, book, lift, m)))));
  };

  const rest = entries.filter(e => e !== leading);
  const statusOf = ({ lift, line }: Entry): Status => line.status === 'still-charting' && liftNow(lift, book.coast, report.t).days >= 3 ? 'third-day' : line.status;
  const groups = GROUPS.flatMap(({ status, title, text: meaning, fact }) => {
    const found = rest.filter(e => statusOf(e) === status);
    if (found.length === 0) return [];
    const hasFact = fact && found.some(e => factOf(e));
    return h('section', { class: `log log-${status}` },
      h('div', { class: 'log-head' }, h('h2', {}, title), h('p', {}, meaning), hasFact && h('span', { class: 'log-column', 'aria-hidden': 'true' }, fact)),
      h('ul', {}, found.map(e => row(e, fact))));
  });

  // A hidden set that was corrected in Hevy since is another set, and that one is on the map.
  const hidden = book.hiddenMarks().filter(({ mark }) => mark.workoutId === id).length;
  const parts: (Node | null)[] = [
    h('div', { class: figure ? 'lead' : 'lead alone' }, text, figure, more),
    undoNote(ctx, book),
    ...(leading ? book.suspects(leading.lift).filter(m => m.workoutId === id).map(m => typoNote(ctx, book, leading.lift, m)) : []),
    groups.length > 0 ? h('div', { class: 'logs' }, groups) : null,
    notMapped(book, unmapped),
    hidden > 0 ? h('p', { class: 'page-line' }, `${plural(hidden, 'set')} of this session ${hidden === 1 ? 'is' : 'are'} hidden from the maps. `, h('a', { href: hrefOf({ page: 'data', sample: book.sample }), class: 'link' }, 'Your data')) : null,
  ];
  return {
    title: at === 0 && !book.sample ? 'Last session' : `Session of ${date(report.t)}`,
    lift: leading?.lift,
    main: parts.filter(el => el !== null),
    shown: () => draw(),
    destroy() {
      destroyChart();
      small.destroy();
    },
  };
}
