import type { Mark } from '../types';

const KG_TOLERANCE = 0.05;
const DAY_MS = 86_400_000;
/** Fewer training days than this say too little about what is usual. */
const LIGHT_DAYS = 5;
const LIGHT_SHARE = 0.3;
const LIGHT_GAP = 2;

/** Calendar day in the viewer's time zone. The same rule as the engine. */
function dayOf(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

/** The value in the middle, or halfway between the two in the middle. */
const median = (sorted: number[]) => (sorted[(sorted.length - 1) >> 1]! + sorted[sorted.length >> 1]!) / 2;

/**
 * The one set of a lift that is far lighter than all the others, or null. Under 30% of the median set weight, alone at
 * its weight, with the next weight more than twice as heavy, on a lift with 5 training days. There can only be one.
 */
export function tooLight(marks: readonly Mark[]): Mark | null {
  const weights = marks.map(m => m.kg).sort((a, b) => a - b);
  const [lightest, next] = weights;
  if (lightest === undefined || next === undefined) return null;
  if (next - lightest <= KG_TOLERANCE || next <= lightest * LIGHT_GAP + KG_TOLERANCE) return null;
  if (lightest >= median(weights) * LIGHT_SHARE) return null;
  if (new Set(marks.map(m => dayOf(m.t))).size < LIGHT_DAYS) return null;
  return marks.find(m => m.kg === lightest)!;
}
