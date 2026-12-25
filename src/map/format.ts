import type { Corner, Units } from '../types';

const KG_PER_LB = 0.45359237;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Quarter steps such as 1.25 stay exact; anything else shows one decimal. */
export function weightNumber(kg: number, units: Units): string {
  const value = units === 'lb' ? kg / KG_PER_LB : kg;
  const quarter = Math.round(value * 4) / 4;
  return String(Math.abs(value - quarter) < 0.006 ? quarter : Math.round(value * 10) / 10);
}

export const weight = (kg: number, units: Units) => `${weightNumber(kg, units)} ${units}`;
export const setText = ({ kg, reps }: Corner, units: Units) => `${weight(kg, units)} × ${reps}`;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Calendar date in the viewer's time zone, as the engine counts days. */
export function dateText(t: number): string {
  const d = new Date(t);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
