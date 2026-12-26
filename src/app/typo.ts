// What the app says about a set that may be a typing slip. Pure, so each claim can be tested.
import { setText } from './format';
import type { Lift, Mark, Units } from '../types';

const KG_TOLERANCE = 0.05;

export type TypoKind = 'heavy' | 'light';

/**
 * Which way a possible typo is off. Needs no field of its own: a set is only called too heavy when an earlier one is
 * lighter, and only called too light when none is. Pass the lift the set came from, so hidden sets are left out.
 */
export function typoKind(lift: Pick<Lift, 'marks'>, mark: Mark): TypoKind {
  return lift.marks.some(m => m.kg + KG_TOLERANCE < mark.kg) ? 'heavy' : 'light';
}

const WHY: Record<TypoKind, string> = {
  heavy: 'It is far heavier than every earlier set, and no later set comes near it.',
  light: 'It is far lighter than every other set of this lift, warm-ups aside.',
};

/** The note about a possible typo. `title` is the part in bold. */
export function typoWords(lift: Pick<Lift, 'marks'>, mark: Mark, units: Units): { title: string; text: string } {
  return { title: `Possible typo: ${setText(mark, units)}.`, text: `${WHY[typoKind(lift, mark)]} Hiding it changes this app only, never Hevy.` };
}
