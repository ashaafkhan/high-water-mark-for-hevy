// Every sentence that states something about the lifter's data. Pure, so each claim can be tested.
import { effort, engine, keyOf } from './adapters/engine';
import { insights, type Break, type Lead, type LiftState } from './adapters/insights';
import { count, date, dayOf, endOfDay, list, plural, setText, weight } from './format';
import { quietLine } from './records';
import type { Coast, Corner, Lift, LiftSet, Mark, NotMappedReason, SessionReport, Units, Workout } from '../types';

const DAY_MS = 86_400_000;
const CHARTING_DAYS = 3;
const KG_TOLERANCE = 0.05;

/** The corner of the lift's own grid that a set belongs to. */
export function cornerOf(lift: Lift, { kg, reps }: Corner): Corner {
  return { kg: lift.weights.findLast(w => w <= kg + KG_TOLERANCE) ?? kg, reps };
}

// ---------- One session ----------

/** `clock` is the real time now. Null in the sample, where the reader is not the lifter: no "you" and no "today". */
export interface Telling { units: Units; clock: number | null }

function dayWord(t: number, clock: number | null): 'Today' | 'Yesterday' | null {
  if (clock === null) return null;
  const ago = dayOf(clock) - dayOf(t);
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : null;
}

const again = (n: number) => (n === 1 ? 'again' : n === 2 ? 'twice' : `${n} times`);
const often = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** What stood before a set that took new ground. */
function whatStoodBefore(set: Corner, previous: Corner[], units: Units): string {
  const asHeavy = previous.filter(c => c.kg + KG_TOLERANCE >= set.kg);
  if (asHeavy.length > 0) {
    const most = Math.max(...asHeavy.map(c => c.reps));
    return `Until then the most at ${weight(set.kg, units)} or heavier was ${plural(most, 'rep')}.`;
  }
  const heaviest = previous.at(-1);
  return heaviest ? `Until then the heaviest set was ${setText(heaviest, units)}.` : '';
}

/** The first set that went past this corner, if there is one. One of the same session can only be a possible typo. */
function passedBy(lift: Lift, corner: Corner, t: number): Mark | null {
  return lift.marks.find(m => {
    const c = cornerOf(lift, m);
    return m.t >= t && c.kg >= corner.kg && c.reps >= corner.reps && (c.kg > corner.kg || c.reps > corner.reps);
  }) ?? null;
}

/** On how many days a lift had been trained by `t`. */
const trainedDays = (lift: Lift, t: number) => new Set(lift.marks.filter(m => m.t <= t).map(m => dayOf(m.t))).size;

/** The headline is about one lift, and `lift` names it. Null only when the session has nothing on a map. */
export interface LeadWords { lift: string | null; headline: string; detail: string[] }

/** The lift a session's headline is about. */
export function leadLift(lead: Lead, coast: Coast): Lift | null {
  return lead.kind === 'nothing-mapped' ? null : coast.lifts.find(l => l.key === lead.liftKey) ?? null;
}

/** What a set that no earlier day had matched was, said without calling it new ground. Checked against the other sets of its own day. */
function improvedWords(lift: Lift, set: Mark, previous: Corner[]): string {
  const soFar = lift.marks.filter(m => m.t <= set.t);
  if (soFar.every(m => m.kg <= set.kg + KG_TOLERANCE) && previous.every(c => c.kg + KG_TOLERANCE < set.kg)) return 'the heaviest set so far';
  if (soFar.every(m => m.reps <= set.reps || Math.abs(m.kg - set.kg) > KG_TOLERANCE) && lift.marks.some(m => m.t < set.t && Math.abs(m.kg - set.kg) <= KG_TOLERANCE)) return 'the most reps so far at that weight';
  return 'which no earlier day had matched';
}

export function leadWords(lead: Lead, report: SessionReport, coast: Coast, { units, clock }: Telling): LeadWords {
  const lift = leadLift(lead, coast);
  const day = dayWord(report.t, clock);
  const yours = clock !== null;
  const when = day === 'Today' ? 'today' : day === 'Yesterday' ? 'yesterday' : date(report.t);
  const did = (n: number) => (yours ? `${day ? `${day} you` : 'This session you'} did it ${again(n)}.` : `This session it was done ${again(n)}.`);
  const say = (headline: string, ...detail: string[]): LeadWords => ({ lift: lift?.title.trim() || (lift && 'Untitled'), headline, detail: detail.filter(Boolean) });
  const effort = 'easier' in lead && lead.easier ? `Logged at RPE ${lead.easier.then} on ${date(lead.easier.date)} and ${lead.easier.now} this time.` : '';
  if (!lift || lead.kind === 'nothing-mapped') return say('Nothing in this session goes on a map.');

  switch (lead.kind) {
    case 'new-ground':
      return say(
        `${setText(lead.set, units)}${lead.set.type === 'dropset' ? ', a drop set,' : ''} for the first time.`,
        `Never matched or beaten before ${when}. ${whatStoodBefore(lead.set, lead.previousEdge, units)}`.trim(),
        quietLine(lift, lead) ?? '',
        lead.alsoNew.length > 0 ? `Also ${list(lead.alsoNew.map(m => `${setText(m, units)}${m.type === 'dropset' ? ', a drop set' : ''}`))}.` : '',
        lead.otherLifts > 0 ? `${plural(lead.otherLifts, 'other lift')} took new ground too.` : '',
      );
    case 'once-best':
      return say(
        `${setText(lead.set, units)} was new ground on ${date(lead.date)}. ${did(lead.timesToday)}`,
        dayOf(lead.lastMatched) === dayOf(lead.date) ? 'It had not been matched since.' : `Before that it was last matched or beaten on ${date(lead.lastMatched)}.`,
        effort,
      );
    case 'matched': {
      const corner = cornerOf(lift, lead.set);
      const first = `First reached on ${date(lead.firstDate)}`;
      if (lead.onMark) {
        const past = passedBy(lift, corner, report.t);
        return say(
          `${setText(lead.set, units)}, level with the most ${past ? 'done at that weight or heavier until then' : 'ever done at that weight or heavier'}.`,
          `${first}, and done ${often(lead.timesToday)} this session. ${past ? `${setText(past, units)} went past it on ${date(past.t)}.` : 'No set has gone past it.'}`,
          effort,
        );
      }
      const moved = coast.lifts.some(l => l.events.some(e => e.workoutId === report.workoutId));
      const called = report.lifts.some(l => l.status === 'new-ground');
      const summary = called ? '' : moved ? ' No new ground was called in this session.' : ' No lift went past its earlier sets in this session.';
      return say(
        `${setText(lead.set, units)}, done ${often(lead.timesToday)}.`,
        `${first}.${summary}`,
        effort,
      );
    }
    case 'charting': {
      const n = trainedDays(lift, report.t);
      return say(
        `${setText(lead.set, units)}, ${lead.improved ? improvedWords(lift, lead.set, lead.previousEdge) : `the heaviest set of its ${n === 1 ? 'first' : n === 2 ? 'second' : 'third'} day`}.`,
        lead.improved ? whatStoodBefore(lead.set, lead.previousEdge, units) : '',
        // The rule is explained at the start, and again when it is about to apply. In between it would only repeat itself.
        n >= CHARTING_DAYS ? 'New ground can be called the next time this lift is done: a set that no earlier set matched or beat.'
          : dayOf(report.t) === dayOf(coast.firstT) ? `The map starts with the first set. After ${CHARTING_DAYS} days on a lift, the app also names sets that no earlier set matched or beat.` : '',
      );
    }
  }
}

/** Today's sets that stood on the high-water mark when the session began, heaviest first. */
export function matchedMarks(lift: Lift, { t, workoutId }: Pick<SessionReport, 't' | 'workoutId'>): Corner[] {
  const edge = lift.events.findLast(e => e.t < t || (e.t === t && e.workoutId < workoutId))?.edge ?? [];
  const today = lift.marks.filter(m => m.workoutId === workoutId).map(m => cornerOf(lift, m));
  return edge.filter(c => today.some(s => s.kg === c.kg && s.reps === c.reps)).reverse();
}

/** Sets in the order they were done, grouped by weight: "35 kg × 17, 17; 30 kg × 12". */
export function setsText(marks: Mark[], units: Units): string {
  const groups: { kg: number; reps: number[] }[] = [];
  for (const { kg, reps } of marks) {
    const last = groups.at(-1);
    if (last && Math.abs(last.kg - kg) <= KG_TOLERANCE) last.reps.push(reps);
    else groups.push({ kg, reps: [reps] });
  }
  return groups.map(g => `${setText({ kg: g.kg, reps: g.reps[0]! }, units)}${g.reps.slice(1).map(r => `, ${r}`).join('')}`).join('; ');
}

// ---------- One lift at one moment ----------

/** For a lift that is also done without a weight: the map knows only the sets that have one, so the words say so. */
const weighted = (lift: Lift) => (lift.bare.length > 0 ? ' with weight' : '');
const notYet = (lift: Lift, t: number) => (lift.bare.some(at => at <= t) ? `No set with weight yet. The first is on ${date(lift.firstT)}.` : `Not logged yet. The first set is on ${date(lift.firstT)}.`);
/** The last time the lift was done at all. */
const lastDay = (lift: Lift, t: number) => date(insights.lastDone(lift, t)!);

export interface LiftNow {
  state: LiftState;
  /** The last set with a weight. Null when there was none yet. */
  lastDone: number | null;
  days: number;
  window: number;
  covered: number;
  reached: number;
  /** Done within the window, with a weight or without. */
  lately: boolean;
}

export function liftNow(lift: Lift, coast: Coast, t: number): LiftNow {
  const seen = lift.marks.filter(m => m.t <= t);
  const window = insights.tideWindow(lift, t);
  const coverage = insights.coverage(lift, t);
  return {
    state: insights.liftState(lift, coast, t),
    lastDone: seen.at(-1)?.t ?? null,
    days: new Set(seen.map(m => dayOf(m.t))).size,
    window, ...coverage,
    lately: coverage.covered > 0 || lift.bare.some(at => at <= t && at > t - window * DAY_MS),
  };
}

const combinations = (n: number) => `weight and rep combination${n === 1 ? '' : 's'}`;

/** "105 of 211", or "all 19", so that nothing reads "19 of 19". */
export const share = (part: number, whole: number) => (part < whole ? `${count(part)} of ${count(whole)}` : whole === 1 ? 'the only' : `all ${count(whole)}`);

/**
 * One lift at one moment, the human facts first. `end` is the end of the timeline. With `back`, the line about a return after a break, that comes first.
 * `told`: the last-time line and the summary of the page already say when the lift was last done, and that it is retired.
 */
export function stateWords(now: LiftNow, lift: Lift, t: number, end: number, units: Units, back = '', told = false): string[] {
  const lines = stateLines(now, lift, t, end, units, back !== '', told);
  return back ? [back, ...lines] : lines;
}
/** `stays`: it was already said that the high-water mark stayed where it was. */
function stateLines(now: LiftNow, lift: Lift, t: number, end: number, units: Units, stays: boolean, told: boolean): string[] {
  const { state, lastDone, days, window, covered } = now;
  if (lastDone === null) return [notYet(lift, t)];
  const past = dayOf(t) < dayOf(end);
  const ago = dayOf(t) - dayOf(lastDone);
  const sets = lift.marks.filter(m => m.t <= t).length;
  const last = lift.events.findLast(e => e.t <= t)!;
  const moved = `The high-water mark ${past ? 'had ' : ''}last moved on ${date(last.t)}, with ${setText(last.corner, units)}.`;
  const totals = `${past ? `By ${date(t)}: ` : ''}${plural(sets, 'set')} on ${plural(days, 'training day')}${weighted(lift)} since ${date(lift.firstT)}.`;
  const done = told ? '' : ` Last done${weighted(lift)} ${date(lastDone)}${ago === 0 ? '' : `, ${plural(ago, 'day')} earlier`}.`;
  switch (state) {
    case 'retired':
      return told ? [moved, totals] : [`Retired. Last done ${lastDay(lift, t)}, while training went on without it.`, moved, totals];
    case 'charting':
      return [`Still charting: ${plural(days, 'training day')} so far. After ${CHARTING_DAYS}, the app also names sets that no earlier set matched or beat.`, `${totals}${done}`];
    case 'resting':
    case 'active':
      return [moved, `${totals}${done}${covered === 0 ? ` Nothing${weighted(lift)} in the last ${window} days, so there is no blue.${stays ? '' : ' The line stays where it was.'}` : ''}`];
  }
}

// ---------- The two lines above a map ----------

const sameSet = (a: Corner, b: Corner) => a.kg === b.kg && a.reps === b.reps;
const sameEdge = (a: Corner[], b: Corner[]) => a.length === b.length && a.every((c, i) => sameSet(c, b[i]!));

/** True when only sets that may be typos stand at this corner by `t`. */
export function onlyTypos(lift: Lift, corner: Corner, t: number, typos: Mark[]): boolean {
  const here = (m: Mark) => m.t <= t && sameSet(cornerOf(lift, m), corner);
  return typos.some(here) && !lift.marks.some(m => !typos.includes(m) && here(m));
}

export interface SummaryWords {
  best: { label: string; text: string };
  /** `colour` is null while the lift has not been logged, and then there is no second line. */
  lately: { colour: 'water' | 'retired' | null; label: string; text: string };
}
export interface SummaryOptions {
  /** Possible typos nobody has judged yet. */
  typos?: Mark[];
  /** The same exercise also has working sets without a weight, which are on no map. */
  unweighted?: boolean;
  /** The page has a last-time line, so its date is not given again. */
  told?: boolean;
}
type SummaryNow = Pick<LiftNow, 'state' | 'lastDone' | 'window'>;

/** A corner in words, with a warning when only a set that may be a typo stands there. */
const tellSet = (lift: Lift, t: number, units: Units, typos: Mark[]) => (c: Corner) =>
  `${setText(c, units)}${onlyTypos(lift, c, t, typos) ? ' (possible typo)' : ''}`;

/** The sets that stand for the whole edge, heaviest first: its two ends, and the hardest corner when that is neither. */
export function bestSets(edge: Corner[]): Corner[] {
  const ends = edge.filter((_, i) => i === 0 || i === edge.length - 1);
  const [hardest] = edge.filter(c => ends.every(end => effort(c) > effort(end) + 1e-9)).sort((a, b) => effort(b) - effort(a));
  return edge.filter(c => ends.includes(c) || c === hardest).reverse();
}

/** The same sets as a line of its own, for a poster. Empty while nothing is logged. */
export function bestLine(lift: Lift, t: number, units: Units, { typos = [], unweighted = false }: SummaryOptions = {}): string {
  const best = bestSets(engine.edgeAt(lift, t)).map(tellSet(lift, t, units, typos));
  if (best.length === 0) return '';
  // Glued, so that a narrow poster breaks the line between its two sentences.
  const added = unweighted ? '\u00a0with\u00a0weight' : '';
  return best.length === 2 ? `Heaviest\u00a0${best[0]}. Most\u00a0reps${added}\u00a0${best[1]}.` : `Best${added}\u00a0${best.join(', ')}.`;
}

/** What the thick line and the blue say at one moment. Every set named is a corner of one of the two edges. */
export function summaryWords(lift: Lift, now: SummaryNow, t: number, units: Units, { typos = [], unweighted = false, told: dated = false }: SummaryOptions = {}): SummaryWords {
  const best = engine.edgeAt(lift, t);
  if (now.lastDone === null || best.length === 0) {
    return { best: { label: '', text: notYet(lift, t) }, lately: { colour: null, label: '', text: '' } };
  }
  const told = tellSet(lift, t, units, typos);
  const sets = bestSets(best).map(told);
  return {
    best: {
      label: unweighted ? 'Best with weight:' : 'Best:',
      // With the longer label there is no room for more words on a phone. Three sets are listed the same way.
      text: sets.length === 2 && !unweighted ? `heaviest ${sets[0]}, most reps ${sets[1]}` : sets.join(', '),
    },
    lately: now.state === 'retired' ? { colour: 'retired', label: 'Retired:', text: retiredWords(lift, now.lastDone, t, dated) }
      : latelyWords(best, engine.tideAt(lift, t, now.window), now, told, unweighted, dated),
  };
}

/** Sets without a weight can be later than the last-time line, and then their date is still news. */
const retiredWords = (lift: Lift, lastDone: number, t: number, dated: boolean) =>
  dated && dayOf(insights.lastDone(lift, t)!) === dayOf(lastDone) ? 'training went on without it' : `last done ${lastDay(lift, t)}`;

function latelyWords(best: Corner[], recent: Corner[], { lastDone, window }: SummaryNow, told: (c: Corner) => string, unweighted: boolean, dated: boolean): SummaryWords['lately'] {
  const text = recent.length === 0 ? dated ? 'nothing' : `nothing. Last ${unweighted ? 'with weight' : 'done'} ${date(lastDone!)}`
    : sameEdge(recent, best) ? 'level with the best'
    : recent.length === 1 ? `up to ${told(recent[0]!)}`
    : `${told(recent.at(-1)!)} to ${told(recent[0]!)}`;
  return { colour: 'water', label: `Lately${unweighted ? ' with weight' : ''}, ${window} days:`, text };
}

/**
 * Every pair of lines the timeline can show, so that room can be kept for the longest. They change only when a set is logged
 * or stops being recent, and a set stays recent for the window in force on the latest day the lift was done.
 */
export function everySummary(lift: Lift, coast: Coast, end: number, units: Units, options: SummaryOptions): SummaryWords[] {
  const logged = [...new Set(lift.marks.map(m => m.t))];
  const leaving = logged.flatMap((t, i) => {
    const stays = insights.tideWindow(lift, t) * DAY_MS;
    return logged.slice(0, i + 1).map(set => set + stays).filter(left => left > t && left < (logged[i + 1] ?? Infinity));
  });
  const times = [coast.firstT, end, ...logged, ...leaving].filter(t => t <= end);
  return times.map(t => summaryWords(lift, {
    state: insights.liftState(lift, coast, t), lastDone: lift.marks.findLast(m => m.t <= t)?.t ?? null, window: insights.tideWindow(lift, t),
  }, t, units, options));
}

// ---------- Two true examples for the key ----------

/** A set that shows the rule: the hardest of the recent edge, or of the whole edge when nothing is recent. Null when it covers nothing else. */
export function exampleOf(lift: Lift, t: number, units: Units): { set: Corner; recent: boolean; text: string } | null {
  const tide = engine.tideAt(lift, t, insights.tideWindow(lift, t));
  const recent = tide.length > 0;
  const [set] = [...(recent ? tide : engine.edgeAt(lift, t))].sort((a, b) => effort(b) - effort(a));
  if (!set) return null;
  const covers = [set.kg > lift.weights[0]! && 'less weight', set.reps > 1 && 'fewer reps'].filter(part => part !== false);
  return covers.length === 0 ? null : { set, recent, text: `${setText(set, units)} also covers ${covers.join(' and ')}` };
}

/** The spot with the most sets by `t`, the heavier one on a tie. With `latest`, among those of the lift's latest day. */
export function busiestSpot(lift: Lift, t: number, latest = false): { set: Corner; sets: number } | null {
  const spots = new Map<string, { set: Corner; sets: number; day: number }>();
  let day = 0;
  for (const mark of lift.marks) {
    if (mark.t > t) break;
    const set = cornerOf(lift, mark);
    const id = `${set.kg}x${set.reps}`;
    day = dayOf(mark.t);
    spots.set(id, { set, sets: (spots.get(id)?.sets ?? 0) + 1, day });
  }
  return [...spots.values()].filter(spot => !latest || spot.day === day).map(({ set, sets }) => ({ set, sets })).sort((a, b) => b.sets - a.sets || b.set.kg - a.set.kg || b.set.reps - a.set.reps)[0] ?? null;
}

/** How far back "lately" reaches on this lift, for the notes below its map. */
export const windowWords = ({ window, days }: LiftNow) => days < 2
  ? `On this lift, lately means the last ${window} days, until a second training day shows its usual gap.`
  : `On this lift, lately means the last ${window} days: twice its usual gap between sessions, never under 14 or over 28.`;

/** The short line under a small map. */
export function captionWords(lift: Lift, t: number): string {
  const last = insights.lastDone(lift, t);
  if (last === null) return `${lift.bare.some(at => at <= t) ? 'No weight' : 'Not'} logged until ${date(lift.firstT)}`;
  return dayOf(last) === dayOf(t) ? 'Done this day' : `Last done ${date(last)}`;
}

/** What the timeline of one lift says at a moment without a break. `end` is the end of the timeline. */
export function momentWords(lift: Lift, now: LiftNow, t: number, end: number): string {
  if (now.lastDone === null) return `${lift.bare.some(at => at <= t) ? 'No weight' : 'Not'} logged yet`;
  if (now.state === 'retired') return 'Retired by this date';
  if (now.covered === 0) return `${lift.bare.length > 0 ? 'Nothing with weight' : 'Not done'} in the last ${now.window} days`;
  if (dayOf(t) >= dayOf(end)) return `High-water mark last moved ${date(lift.events.at(-1)!.t)}`;
  const matched = `${share(now.covered, now.reached)} combination${now.reached === 1 ? '' : 's'} matched lately`;
  return matched[0]!.toUpperCase() + matched.slice(1);
}

/** The heaviest set by then, with the most reps done at that weight. */
export function heaviestWords(lift: Lift, t: number, units: Units): string {
  const top = engine.edgeAt(lift, t).at(-1);
  return top ? `Heaviest ${setText(top, units)}` : '';
}

/**
 * The two lines of a card: the heaviest set, and what the latest day added. When that is the same set it is told once, as new ground.
 * `dated`: the card gives the date of its new ground already, so only the heaviest set is told.
 */
export function cardWords(lift: Lift, now: LiftNow, t: number, units: Units, dated: boolean): { heaviest: string; ground: string } {
  const heaviest = heaviestWords(lift, t, units);
  const taken = dated ? [] : groundTaken(lift, now, t);
  if (taken.length === 0) return { heaviest, ground: '' };
  const top = engine.edgeAt(lift, t).at(-1)!;
  const others = taken.filter(c => c.kg !== top.kg).map(c => setText(c, units));
  if (others.length === taken.length) return { heaviest, ground: `New ground: ${list(others.slice(0, 2))}` };
  return { heaviest: '', ground: `New ground: ${setText(top, units)}, the heaviest set${others.length > 0 ? `, and ${others[0]}` : ''}` };
}

/** What the lift's latest day added, hardest first: the same rule by which a map shows the accent. */
export function groundTaken(lift: Lift, now: LiftNow, t: number): Corner[] {
  if (now.lastDone === null || now.days <= CHARTING_DAYS || now.covered === 0) return [];
  const before = engine.edgeAt(lift, new Date(now.lastDone).setHours(0, 0, 0, 0) - 1);
  return engine.edgeAt(lift, t).filter(c => !engine.isReached(before, c.kg, c.reps)).sort((a, b) => effort(b) - effort(a));
}

/** What a small map shows beyond the lines under it, for people who cannot see it. */
export function tileWords(lift: Lift, now: LiftNow, t: number, units: Units): string {
  if (now.lastDone === null) return '';
  const lately = now.state === 'retired' ? 'Retired' : now.covered === 0 ? `Nothing${weighted(lift)} lately` : `Done lately: ${share(now.covered, now.reached)} ${combinations(now.reached)}`;
  return `. Most reps ${setText(engine.edgeAt(lift, t)[0]!, units)}. ${lately}.`;
}

export interface SpotNote {
  title: string; land: 'tide' | 'foreshore' | 'dry'; lines: string[]; here: Mark[];
  /** The one fact that matters most, for places with a single line. */
  short: string;
}

/** The most ever done at one weight, and lately. */
function atWeightWords(lift: Lift, kg: number, t: number, units: Units): string {
  const at = insights.atWeight(lift, kg, t);
  if (!at) return `Nothing at ${weight(kg, units)} or heavier by ${date(t)}.`;
  const window = insights.tideWindow(lift, t);
  return `Most at ${weight(kg, units)} or heavier: ${plural(at.most, 'rep')}, first on ${date(at.first.t)}. ${at.lately === null ? `None in the last ${window} days.` : `In the last ${window} days: ${at.lately}.`}`;
}

/** What is known about one weight and rep count, as of `t`. `end` is the end of the timeline. */
export function spotNote(lift: Lift, spot: Corner, t: number, end: number, units: Units): SpotNote {
  const title = setText(spot, units);
  const seen = lift.marks.filter(m => m.t <= t);
  const here = seen.filter(m => m.reps === spot.reps && cornerOf(lift, m).kg === spot.kg);
  const first = engine.firstReached(lift, spot.kg, spot.reps, t);
  const atWeight = atWeightWords(lift, spot.kg, t, units);
  const past = dayOf(t) < dayOf(end);
  const by = (mark: Mark) => (mark.reps === spot.reps && cornerOf(lift, mark).kg === spot.kg ? ', with exactly this set' : `, by ${setText(mark, units)}`);
  if (!first) {
    const never = `Never done${past ? ` by ${date(t)}` : ''}`;
    const later = past ? engine.firstReached(lift, spot.kg, spot.reps, end) : null;
    return { title, land: 'dry', here, short: never, lines: [`${never}.`, later ? `First reached ${date(later.mark.t)}${by(later.mark)}.` : '', atWeight].filter(Boolean) };
  }
  const { mark } = first;
  const last = seen.findLast(m => m.reps >= spot.reps && cornerOf(lift, m).kg >= spot.kg) ?? mark;
  const trainedSince = seen.some(m => dayOf(m.t) > dayOf(mark.t));
  const wet = engine.isReached(engine.tideAt(lift, t, insights.tideWindow(lift, t)), spot.kg, spot.reps);
  const short = `First reached ${date(mark.t)}`;
  return {
    title, here, short, land: wet ? 'tide' : 'foreshore',
    lines: [
      `${short}${by(mark)}.`,
      dayOf(last.t) > dayOf(mark.t) ? `Last matched or beaten ${date(last.t)}.` : trainedSince ? `Not matched on a later day${past ? ` by ${date(t)}` : ''}.` : '',
      atWeight,
    ].filter(Boolean),
  };
}

/** Combinations never done, one rep past the most so far. Facts, so each says what the most has been. Empty when the latest sets were well inside. */
export interface NextStep { spot: Corner; title: string; fact: string }
export function justPast(lift: Lift, units: Units, limit = 4): NextStep[] {
  // The latest sets are those within the lift's own window, so none from before a break. The page counts it from the end of the day.
  const since = endOfDay(lift.lastT) - insights.tideWindow(lift, lift.lastT) * DAY_MS;
  // A weight that only a possible typo used is no weight of this lift.
  const used = new Set(lift.marks.filter(m => !lift.suspects.includes(m)).map(m => cornerOf(lift, m).kg));
  return engine.dryGround(lift, Infinity, since).filter(spot => used.has(spot.kg)).slice(0, limit).map(spot => {
    const most = insights.atWeight(lift, spot.kg, lift.lastT)?.most ?? 0;
    return { spot, title: setText(spot, units), fact: `Most so far: ${plural(most, 'rep')}` };
  });
}

// ---------- All lifts at one moment ----------

/** Every lift in use at the end of the timeline, also those the coastline has no room for. */
export interface CoastNow { lifts: number; logged: number; lately: number; /** The lift's name when there is only one. */ only?: string }

export function coastWords({ lifts, logged, lately, only }: CoastNow): string {
  if (lifts === 1) return `${only ?? 'This lift'} was ${lately ? 'done lately' : logged ? 'not done lately' : 'not logged yet'}.`;
  const many = `${count(lifts)} lifts`;
  if (logged === 0) return `None of ${many} logged yet.`;
  return `${lately === 0 ? 'None of' : lately === lifts ? 'All' : `${count(lately)} of`} ${many} done lately.`;
}

/** True when a recent set has as many reps as were ever done at its weight or heavier. */
export function isLevel(lift: Lift, now: LiftNow, t: number): boolean {
  if (now.covered === 0) return false;
  const most = (edge: Corner[], kg: number) => edge.find(c => c.kg >= kg)?.reps;
  const [best, recent] = [engine.edgeAt(lift, t), engine.tideAt(lift, t, now.window)];
  return recent.some(c => most(best, c.kg) === c.reps);
}

/** How the recent sets compare with the bests. `windows` are those of the lifts done lately; without any there is nothing to compare. */
export function levelWords({ lifts, level, windows }: { lifts: number; level: number; windows: number[] }): string {
  if (windows.length === 0) return '';
  const who = lifts === 1 ? (level ? 'It' : 'It has not') : level === 0 ? 'None' : level === lifts ? 'All' : count(level);
  return `${who} matched or ${lifts === 1 && level === 0 ? 'beaten' : 'beat'} a best in ${lastDays(windows)}.`;
}

/** How to read the coastline, in one breath. On a phone it holds only some of the lifts. */
export const coastRule = (drawn: number, lifts = drawn) => (drawn === 1
  ? 'The higher the line, the more reps.'
  : drawn < lifts ? `Each stretch is one of the ${count(drawn)} most trained. Further from the middle bar means more reps.`
  : 'Each stretch of coast is one lift. The further it runs from the middle bar, the more reps.');

/** What a break leaves as it was. */
export const breakWords = (lastSession: number, drawn: number) => `Last session ${date(lastSession)}. ${drawn === 1 ? 'The mark stands.' : 'Every mark stands.'}`;

/** How far back the blue of the coastline reaches, given the windows of the lifts that have any. */
export const coastWindow = (windows: number[]): string => `Lately, ${lastDays(windows)}${new Set(windows).size > 1 ? ', by lift' : ''}`;
function lastDays(windows: number[]): string {
  const [short, long] = [Math.min(...windows), Math.max(...windows)];
  return short === long ? `the last ${long} days` : `the last ${short} to ${long} days`;
}

/** Which lifts are on the coastline. The choice is made once, for the end of the timeline, and the picture keeps it in a replay. */
export function coastCaption(drawn: number, inUse: number, retired: number, now: number): string {
  const below = retired > 0 && inUse > 0 ? ` ${plural(retired, 'retired lift')} ${retired === 1 ? 'is' : 'are'} below.` : '';
  const bar = 'One block of the bar per weight, lightest on the left.';
  if (drawn === 1) return `${bar}${below}`;
  const which = inUse === 0 ? `${count(drawn)} retired lifts` : drawn < inUse ? `the ${count(drawn)} most trained of the ${count(inUse)} lifts in use on ${date(now)}` : `the ${count(drawn)} lifts in use on ${date(now)}`;
  return `These are ${which}.${below} ${bar}`;
}

// ---------- Breaks and lists ----------

export function breakAt(breaks: Break[], t: number): { day: number; days: number; ongoing: boolean } | null {
  const found = breaks.find(b => dayOf(t) > dayOf(b.from) && (dayOf(t) < dayOf(b.to) || (b.ongoing && dayOf(t) <= dayOf(b.to))));
  return found ? { day: dayOf(t) - dayOf(found.from), days: found.days, ongoing: found.ongoing } : null;
}

export type Reason = NotMappedReason | 'hidden' | 'warm-ups' | 'no-sets';

/** Exercises of one session that put nothing on a map, with the reason that holds for that session. `mapped` are the keys of the lifts it did put there: a renamed exercise keeps its key, not its title. */
export function unmappedIn({ exercises }: Workout, mapped: ReadonlySet<string>): { title: string; reason: Reason }[] {
  const byTitle = new Map<string, LiftSet[]>();
  for (const { title, templateId, sets } of exercises) if (!mapped.has(keyOf({ title, templateId, sets }))) byTitle.set(title, [...(byTitle.get(title) ?? []), ...sets]);
  return [...byTitle].map(([title, sets]) => {
    const working = sets.filter(s => s.type !== 'warmup');
    const reason: Reason = sets.length === 0 ? 'no-sets'
      : /\bassisted\b/i.test(title) ? 'assisted'
      : working.length === 0 ? 'warm-ups'
      // The engine maps every such set, so one that is missing was hidden here.
      : working.some(s => (s.kg ?? 0) > 0 && (s.reps ?? 0) >= 1) ? 'hidden'
      : working.some(s => (s.km ?? 0) > 0 || (s.sec ?? 0) > 0) ? 'timed-or-distance'
      : working.some(s => (s.reps ?? 0) >= 1) ? 'bodyweight' : 'too-few-sets';
    return { title, reason };
  });
}

/** Why there is nothing to draw, in one sentence that is true of every exercise given. */
export function whyNothing(reasons: Reason[]): string {
  const found = new Set(reasons.filter(r => r !== 'no-sets'));
  const only = (...some: Reason[]) => [...found].every(r => some.includes(r));
  if (found.size === 0) return 'No sets were logged.';
  if (only('hidden')) return 'Every set for a map is hidden.';
  if (only('warm-ups')) return 'Only warm-up sets here, and those never count.';
  if (only('assisted')) return 'Assisted lifts are left out: a lower number is harder there.';
  if (only('bodyweight', 'timed-or-distance', 'too-few-sets')) return 'A map needs sets with both a weight and a rep count, and none of these have them.';
  return 'None of these sets can go on a map. The reasons are below.';
}
export const REASONS: Record<Reason, string> = {
  hidden: 'all its sets are hidden here',
  'warm-ups': 'warm-up sets only, which never count',
  'no-sets': 'no sets logged',
  bodyweight: 'bodyweight only, no weight logged',
  assisted: 'assisted, where a lower number is harder',
  'timed-or-distance': 'timed or distance work',
  'too-few-sets': 'no set with both a weight and a rep count',
};

/** Dates to label on the timeline: years, quarters or months, depending on its length. None on a short one. */
export interface Tick { t: number; label: string }
export function ticks(from: number, to: number): Tick[] {
  const days = (to - from) / DAY_MS;
  if (days <= 45) return [];
  const start = new Date(from);
  const found: Tick[] = [];
  const step = days > 400 ? 12 : days > 200 ? 3 : 1;
  const first = step === 12 ? new Date(start.getFullYear() + 1, 0, 1) : new Date(start.getFullYear(), Math.ceil((start.getMonth() + 1) / step) * step, 1);
  for (let d = first; d.getTime() < to; d = new Date(d.getFullYear(), d.getMonth() + step, 1)) {
    const month = date(d.getTime()).split('\u00a0')[1]!;
    found.push({ t: d.getTime(), label: step === 12 || d.getMonth() === 0 ? String(d.getFullYear()) : month });
  }
  const every = Math.ceil(found.length / 9);
  return found.filter((_, i) => i % every === 0);
}
