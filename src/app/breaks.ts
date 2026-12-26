// What the app says about coming back after time off. Pure, so each claim can be tested.
import type { Break } from './adapters/insights';
import { date, dayOf, plural } from './format';
import type { Lift } from '../types';

/** How long after a lift's first day back its page still mentions the break. */
const BACK_DAYS = 28;
/** A lift that came back later than this after training did was away for other reasons than the break. */
const WITH_TRAINING_DAYS = 14;

/**
 * Days between a session and the one logged before it, when that gap is one of the breaks. Null otherwise.
 * `previous` is the start of the session before, or null for the first one ever.
 */
export function daysAway(breaks: readonly Break[], t: number, previous: number | null): number | null {
  return breaks.find(b => !b.ongoing && b.to === t && b.from === previous)?.days ?? null;
}

/** For the small line above a session's headline. Empty when there is nothing to say. */
export function returnWords(breaks: readonly Break[], t: number, previous: number | null): string {
  const days = daysAway(breaks, t, previous);
  return days === null ? '' : `First session logged after ${plural(days, 'day')}`;
}

export interface Back {
  /** The lift's first day after the break, with a weight or without. */
  t: number;
  break: Break;
}

/**
 * The lift's return after the latest break that had ended by `t`. Null unless the lift was done before that break too,
 * its first day back is within 14 days of the end of the break, `t` is at most 28 days after that day, and its
 * high-water mark has not moved from that day until `t`.
 */
export function backAfterBreak(lift: Lift, breaks: readonly Break[], t: number): Back | null {
  const gap = breaks.findLast(b => !b.ongoing && b.to <= t);
  if (!gap || lift.firstT > gap.from) return null;
  const first = Math.min(lift.marks.find(m => m.t >= gap.to)?.t ?? Infinity, lift.bare.find(at => at >= gap.to) ?? Infinity);
  if (first > t || dayOf(first) - dayOf(gap.to) > WITH_TRAINING_DAYS || dayOf(t) - dayOf(first) > BACK_DAYS) return null;
  return lift.events.some(e => e.t >= first && e.t <= t) ? null : { t: first, break: gap };
}

/** The first line of the text about a lift. Empty when there is nothing to say. */
export function backWords(lift: Lift, breaks: readonly Break[], t: number): string {
  const back = backAfterBreak(lift, breaks, t);
  if (!back) return '';
  const { days, to } = back.break;
  const off = `a ${days}-day break in training`;
  // Training can start again before this lift does. Then the break did not end on this lift's day, and the line says when it did.
  const when = dayOf(back.t) === dayOf(to)
    ? `Back on ${date(back.t)} after ${off}.`
    : `This lift was back on ${date(back.t)}, after ${off} that ended on ${date(to)}.`;
  return `${when} The high-water mark stayed where it was.`;
}
