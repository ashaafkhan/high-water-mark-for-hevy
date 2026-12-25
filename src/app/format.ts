import { weightNumber } from '../map/format';
import type { Corner, Units } from '../types';

const DAY_MS = 86_400_000;
const NBSP = '\u00a0';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The map's own rule, so the page, the map and the poster never show the same weight two ways. */
export const amount = weightNumber;
export const weight = (kg: number, units: Units) => `${amount(kg, units)}${NBSP}${units}`;
export const setText = ({ kg, reps }: Corner, units: Units) => `${weight(kg, units)}${NBSP}×${NBSP}${reps}`;

const KG_PER_LB = 0.45359237;
/** Hevy stores kilograms, so 135 lb arrives as 61.23. Most sets on whole or half pounds, and off the half kilograms, means a log kept in pounds. */
export function loggedUnits(weights: number[]): Units {
  const near = (kg: number, step: number) => Math.abs(kg - Math.round(kg / step) * step) < 0.006;
  const pounds = weights.filter(kg => near(kg, KG_PER_LB / 2) && !near(kg, 0.5)).length;
  return pounds * 2 > weights.length ? 'lb' : 'kg';
}

export const count = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)}${NBSP}${n === 1 ? one : many}`;

export function date(t: number): string {
  const d = new Date(t);
  return `${d.getDate()}${NBSP}${MONTHS[d.getMonth()]}${NBSP}${d.getFullYear()}`;
}

/** Calendar day in the viewer's time zone, as a day number. The same rule as the engine. */
export function dayOf(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}
/** The last moment of the day `n` days after the day holding `t`, so that a date on the timeline includes its sessions. */
export function endOfDay(t: number, n = 0): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 23, 59, 59, 999).getTime();
}

export function isoDay(t: number): string {
  const d = new Date(t);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
export function parseDay(text: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text ?? '');
  if (!m) return null;
  const t = new Date(+m[1]!, +m[2]! - 1, +m[3]!).getTime();
  return isoDay(t) === text ? endOfDay(t) : null;
}

export function list(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}
