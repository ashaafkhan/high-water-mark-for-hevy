// Contract for src/insights/index.ts: pure functions built on the engine. No DOM, no clock: `now` is always passed in.
import type { Coast, Corner, Lift, Mark, SessionReport, Workout } from '../types';

export type LiftState = 'active' | 'resting' | 'retired' | 'charting';

/** A gap in all training of 14 days or more. `backAfterDays` is null until the lifter is back. */
export interface Break { from: number; to: number; days: number; ongoing: boolean }

/** How much of a lift's reached ground the current tide covers, counted in weight and rep combinations. */
export interface Coverage { covered: number; reached: number }
export interface TidePoint { t: number; covered: number; reached: number }

/**
 * Effort logged for the same weight and reps on the day it was first reached (`date`) and in this session. Given only when
 * every such set of this session is rated below every rated one of that day: `now` is the highest of today, `then` the lowest of that day.
 */
export interface Easier { then: number; now: number; date: number }

/** What was reached at one weight. `most` counts sets at that weight or heavier. */
export interface AtWeight {
  most: number;
  /** The set that first got there. It may have been heavier. */
  first: Mark;
  /** The same count within the lift's current tide window, or null when the tide is out at this weight. */
  lately: number | null;
}

/** The one thing worth saying about a session. The app writes the sentence, so every field is a fact. */
export type Lead =
  /**
   * `set` is the hardest new set, a normal one if there is any: check `set.type` for 'dropset' and say so.
   * `alsoNew` holds this lift's other new sets that `set` does not cover, in the same order. `otherLifts` counts further lifts with new ground.
   */
  | { kind: 'new-ground'; liftKey: string; set: Mark; alsoNew: Mark[]; previousEdge: Corner[]; otherLifts: number }
  /** `date` is at least 60 days before the session. `lastMatched` is the last time before it that this was matched or beaten. */
  | { kind: 'once-best'; liftKey: string; set: Mark; date: number; timesToday: number; lastMatched: number; easier: Easier | null }
  /** `onMark`: the set stood on the high-water mark when the session began. Otherwise the ground was reached before and passed since. */
  | { kind: 'matched'; liftKey: string; set: Mark; firstDate: number; onMark: boolean; timesToday: number; easier: Easier | null }
  /**
   * `improved`: no set of the earlier days had matched or beaten `set`, and `previousEdge` is what stood. It is too early to call that new ground.
   * Otherwise `set` is the heaviest of the day, and on a first day `previousEdge` is empty.
   */
  | { kind: 'charting'; liftKey: string; set: Mark; improved: boolean; previousEdge: Corner[]; daysUntilMapped: number }
  | { kind: 'nothing-mapped' };

export interface Insights {
  /** Twice the lift's usual gap between training days before t, clamped to 14 to 28 days. */
  tideWindow(lift: Lift, t: number): number;
  /** The last time a lift was done by `t`, with a weight or without. Null when it had never been on a map by then. */
  lastDone(lift: Lift, t: number): number | null;
  /** Retired: not done for 60+ days, with a weight or without, while the lifter kept training. Resting: outside its tide window. Charting: fewer than 3 training days. */
  liftState(lift: Lift, coast: Coast, t: number): LiftState;
  breaks(workouts: Workout[], now: number): Break[];
  coverage(lift: Lift, t: number): Coverage;
  /**
   * Summed over the lifts given: every moment the sum changes, with a point just before it, plus `points` evenly
   * spaced samples and every break edge. Hold each value until the next point and the line is right at any time.
   */
  tideLine(lifts: Lift[], from: number, to: number, points: number): TidePoint[];
  lead(report: SessionReport, coast: Coast): Lead;
  /** Facts about one weight as of `t`, or null when nothing that heavy was done by then. */
  atWeight(lift: Lift, kg: number, t: number): AtWeight | null;
  /** The most recent session that leads with new ground, possible typos aside. Null when there is none. */
  latestNewGround(workouts: Workout[], coast: Coast): string | null;
  /** Most recent session first. */
  sessionIds(workouts: Workout[]): string[];
}
