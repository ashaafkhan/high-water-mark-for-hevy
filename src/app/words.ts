// Every sentence that states something about the lifter's data. Pure, so each claim can be tested.
import { effort, engine } from './adapters/engine';
import { insights, type Break, type Lead, type LiftState } from './adapters/insights';
import { count, date, dayOf, list, plural, setText, weight } from './format';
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

/** The first later set that went past this corner, if there is one. */
function passedBy(lift: Lift, corner: Corner, t: number): Mark | null {
  return lift.marks.find(m => {
    const c = cornerOf(lift, m);
    return m.t > t && c.kg >= corner.kg && c.reps >= corner.reps && (c.kg > corner.kg || c.reps > corner.reps);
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
          `${setText(lead.set, units)}, level with the most ${past ? 'done at that weight by then' : 'ever done at that weight'}.`,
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

export interface LiftNow {
  state: LiftState;
  /** Null when the lift had not been logged yet. */
  lastDone: number | null;
  days: number;
  window: number;
  covered: number;
  reached: number;
}

export function liftNow(lift: Lift, coast: Coast, t: number): LiftNow {
  const seen = lift.marks.filter(m => m.t <= t);
  return {
    state: insights.liftState(lift, coast, t),
    lastDone: seen.at(-1)?.t ?? null,
    days: new Set(seen.map(m => dayOf(m.t))).size,
    window: insights.tideWindow(lift, t),
    ...insights.coverage(lift, t),
  };
}

const combinations = (n: number) => `weight and rep combination${n === 1 ? '' : 's'}`;

/** "105 of 211", or "all 19", so that nothing reads "19 of 19". */
export const share = (part: number, whole: number) => (part < whole ? `${count(part)} of ${count(whole)}` : whole === 1 ? 'the only' : `all ${count(whole)}`);

/** One lift at one moment, the human facts first. `end` is the end of the timeline. */
export function stateWords(now: LiftNow, lift: Lift, t: number, end: number, units: Units): string[] {
  const { state, lastDone, days, window, covered } = now;
  if (lastDone === null) return [`Not logged yet. The first set is on ${date(lift.firstT)}.`];
  const past = dayOf(t) < dayOf(end);
  const ago = dayOf(t) - dayOf(lastDone);
  const sets = lift.marks.filter(m => m.t <= t).length;
  const last = lift.events.findLast(e => e.t <= t)!;
  const moved = `The high-water mark ${past ? 'had ' : ''}last moved on ${date(last.t)}, with ${setText(last.corner, units)}.`;
  const totals = `${past ? `By ${date(t)}: ` : ''}${plural(sets, 'set')} on ${plural(days, 'training day')} since ${date(lift.firstT)}.`;
  const done = `Last done ${date(lastDone)}${ago === 0 ? '' : `, ${plural(ago, 'day')} earlier`}.`;
  switch (state) {
    case 'retired':
      return [`Retired. Last done ${date(lastDone)}, while training went on without it.`, moved, totals];
    case 'charting':
      return [`Still charting: ${plural(days, 'training day')} so far. After ${CHARTING_DAYS}, the app also names sets that no earlier set matched or beat.`, `${totals} ${done}`];
    case 'resting':
    case 'active':
      return [moved, `${totals} ${done}${covered === 0 ? ` Nothing in the last ${window} days, so there is no blue. The line stays where it was.` : ''}`];
  }
}

/** How far back "lately" reaches on this lift, for the key. */
export const windowWords = ({ window, days }: LiftNow) => days < 2
  ? `On this lift, lately means the last ${window} days, until a second training day shows its usual gap.`
  : `On this lift, lately means the last ${window} days: twice its usual gap between sessions, never under 14 or over 28.`;

/** The short line under a small map. */
export function captionWords(lift: Lift, t: number): string {
  const last = lift.marks.findLast(m => m.t <= t);
  if (!last) return `Not logged until ${date(lift.firstT)}`;
  return dayOf(last.t) === dayOf(t) ? 'Done this day' : `Last done ${date(last.t)}`;
}

/** The heaviest set by then, with the most reps done at that weight. */
export function heaviestWords(lift: Lift, t: number, units: Units): string {
  const top = engine.edgeAt(lift, t).at(-1);
  return top ? `Heaviest ${setText(top, units)}` : '';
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
  const lately = now.state === 'retired' ? 'Retired' : now.covered === 0 ? 'Nothing lately' : `Done lately: ${share(now.covered, now.reached)} ${combinations(now.reached)}`;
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
  return engine.dryGround(lift, limit).map(spot => {
    const most = insights.atWeight(lift, spot.kg, lift.lastT)?.most ?? 0;
    return { spot, title: setText(spot, units), fact: `Most so far: ${plural(most, 'rep')}` };
  });
}

// ---------- All lifts at one moment ----------

/** The lifts drawn on the coastline, and no others, so that the words count what the picture shows. `away` is true in a break. */
export interface CoastNow { drawn: number; logged: number; lately: number; lastSession: number | null; away: boolean; /** The lift's name when only one is drawn. */ only?: string }

export function coastWords({ drawn, logged, lately, lastSession, away, only }: CoastNow): string {
  if (away && lately === 0 && logged > 0 && lastSession !== null) return `Last session ${date(lastSession)}. ${drawn === 1 ? 'The mark stands.' : 'Every mark stands.'}`;
  if (drawn === 1) return `${only ?? 'This lift'} was ${lately ? 'done lately' : logged ? 'not done lately' : 'not logged yet'}.`;
  if (logged === 0) return `None of these ${count(drawn)} lifts logged yet.`;
  return `${lately === 0 ? 'None' : lately === drawn ? 'All' : count(lately)} of these ${count(drawn)} lifts ${lately === 1 ? 'was' : 'were'} done lately.`;
}

/** What the lifts on the coastline are. The choice is made once, for the end of the timeline, and the picture keeps it in a replay. */
export function coastCaption(drawn: number, inUse: number, retired: number, now: number): string {
  const bar = 'one block of the bar per weight, lightest on the left. Reps count outwards. A dot is a spot where a set was logged.';
  const below = retired > 0 && inUse > 0 ? ` ${plural(retired, 'retired lift')} ${retired === 1 ? 'is' : 'are'} below.` : '';
  if (drawn === 1) return `The bar has one block per weight, lightest on the left. Reps count upwards. A dot is a spot where a set was logged.${below}`;
  const which = inUse === 0 ? `${count(drawn)} retired lifts` : drawn < inUse ? `The ${count(drawn)} most trained of the ${count(inUse)} lifts in use on ${date(now)}` : `The ${count(drawn)} lifts in use on ${date(now)}`;
  return `${which}, side by side along the water.${below} Each has ${bar}`;
}

// ---------- Breaks and lists ----------

export function breakAt(breaks: Break[], t: number): { day: number; days: number; ongoing: boolean } | null {
  const found = breaks.find(b => dayOf(t) > dayOf(b.from) && (dayOf(t) < dayOf(b.to) || (b.ongoing && dayOf(t) <= dayOf(b.to))));
  return found ? { day: dayOf(t) - dayOf(found.from), days: found.days, ongoing: found.ongoing } : null;
}

export type Reason = NotMappedReason | 'hidden' | 'warm-ups' | 'no-sets';

/** Exercises of one session that put nothing on a map, with the reason that holds for that session. `mapped` are the lifts it did put there. */
export function unmappedIn({ exercises }: Workout, mapped: ReadonlySet<string>): { title: string; reason: Reason }[] {
  const byTitle = new Map<string, LiftSet[]>();
  for (const { title, sets } of exercises) if (!mapped.has(title)) byTitle.set(title, [...(byTitle.get(title) ?? []), ...sets]);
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
