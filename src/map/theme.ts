// Reads the map's colours and faces from CSS variables. theme.css holds the defaults.
const FALLBACK = {
  land: '#f0d285', shore: '#a3be8c', water: '#8cc4dc', deep: '#d9eef3', coast: '#1f6484', ink: '#14222d', paper: '#fff9e8', grid: '#14222d1f',
  count: '#26391f', 'count-wet': '#0b3a52', accent: '#86084b', retired: '#dcc78c', 'retired-ink': '#5a4f2c',
  figures: '"Barlow Condensed"', lettering: '"Newsreader"',
};
export type Theme = typeof FALLBACK & {
  /** Bands along the shore, from the shoreline inwards. Open water is `deep`. */
  waters: string[];
};

const BANDS = 5;

export function mix(a: string, b: string, share: number): string {
  const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const to = channels(b);
  return `rgb(${channels(a).map((v, i) => Math.round(v + (to[i]! - v) * share)).join(' ')})`;
}

const isHex = (c: string) => /^#[\da-f]{6}$/i.test(c);

export function readTheme(element: Element): Theme {
  const style = getComputedStyle(element);
  const theme = Object.fromEntries(Object.entries(FALLBACK).map(([key, value]) => [key, style.getPropertyValue(`--map-${key}`).trim() || value])) as typeof FALLBACK;
  const waters = Array.from({ length: BANDS }, (_, i) =>
    isHex(theme.water) && isHex(theme.deep) ? mix(theme.water, theme.deep, i / BANDS) : theme.water);
  return { ...theme, waters };
}

export const figures = (theme: Theme, px: number, weight: 500 | 700 = 500) => `${weight} ${px}px ${theme.figures}, "Arial Narrow", sans-serif`;
export const lettering = (theme: Theme, px: number) => `italic 500 ${px}px ${theme.lettering}, Georgia, serif`;
