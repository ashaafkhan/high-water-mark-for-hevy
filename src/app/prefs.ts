import type { Units } from '../types';

export type Theme = 'light' | 'dark';

/** localStorage can be blocked, full or edited by hand. None of that may stop the app. */
export function read<T>(key: string, isValid: (value: unknown) => value is T): T | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return isValid(value) ? value : null;
  } catch {
    return null;
  }
}
/** False when nothing could be stored, so the choice lasts for this visit only. */
export function write(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const isUnits = (v: unknown): v is Units => v === 'kg' || v === 'lb';
const isTheme = (v: unknown): v is Theme => v === 'light' || v === 'dark';

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Prefs {
  private chosen = read('hwm.units', isUnits);
  private logged: Units = 'kg';
  theme: Theme = read('hwm.theme', isTheme) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  get units(): Units { return this.chosen ?? this.logged; }
  /** The unit this lifter seems to log in. It counts only until somebody chooses one. */
  suggest(units: Units) { this.logged = units; }
  setUnits(units: Units) {
    this.chosen = units;
    write('hwm.units', units);
  }
  setTheme(theme: Theme) {
    this.theme = theme;
    write('hwm.theme', theme);
    this.applyTheme();
  }
  applyTheme() {
    document.documentElement.dataset.theme = this.theme;
    const paper = getComputedStyle(document.documentElement).getPropertyValue('--land').trim();
    if (paper) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', paper);
  }
}
