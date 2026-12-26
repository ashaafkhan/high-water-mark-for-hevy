import type { SummaryOptions } from '../app/words';
import type { Coast, Lift, Units, Workout } from '../types';
import { BRAND } from '../brand';
import { coastPoster, coastWords } from './coast';
import type { Moment } from './facts';
import { loadFaces, type Faces } from './fonts';
import { SPECS, type Kind, type Theme } from './furniture';
import { liftPoster, liftWords } from './lift';

export type { Moment };
export type PosterKind = Kind;
export interface PosterOptions {
  /** One lift's chart. Without it the poster is the whole coast. */
  lift?: Lift;
  /** With `lift`: the poster leads with one set of one session, and is charted as of that session instead of `t`. */
  moment?: Moment;
  coast: Coast; workouts: Workout[]; t: number; units: Units; theme: Theme; caption?: string;
  /** With `lift`: what its best sets need said about them. */
  summary?: SummaryOptions;
  /** Names the breaks in training, in the drawing and in words. Not everybody wants to hand those on, so only when asked. */
  showBreaks?: boolean;
}

/** Builds the SVG. No DOM and no clock, so the same input always gives the same sheet. */
export function composePoster(faces: Faces, kind: PosterKind, { lift, moment, coast, workouts, ...rest }: PosterOptions, address: string): string {
  const request = { kind, address, ...rest };
  return lift ? liftPoster(faces, lift, coast, workouts, request, moment) : coastPoster(faces, coast, workouts, request);
}

const SHAPES: Record<PosterKind, string> = { story: 'Story', square: 'Square', print: 'Print' };

/** The poster in words, for the preview's alternative text. Needs no lettering, so it is ready before the picture. */
export function describePoster(kind: PosterKind, { lift, moment, coast, workouts, ...rest }: PosterOptions): string {
  const words = lift ? liftWords(lift, coast, { kind, address: '', ...rest }, moment) : coastWords(coast, workouts, { kind, t: rest.t, showBreaks: rest.showBreaks });
  return `${SHAPES[kind]} poster, ${rest.theme === 'night' ? 'night' : 'light'} chart. ${words.title}. ${words.text}`;
}

/** Fetches the lettering ahead of the first poster. Rejects with `NeedsConnection` when it cannot be fetched. */
export async function preloadPoster(): Promise<void> { await loadFaces(); }

/** The address in `src/brand.ts`, or the host this page is on. Nothing on a developer's machine or a preview deployment, where the address would lead nobody back. */
export function siteAddress(address: string = BRAND.address, host: string = globalThis.location?.host ?? ''): string {
  if (address) return address;
  if (/-git-.+\.vercel\.app$|-[a-z0-9]{9}-[a-z0-9-]+\.vercel\.app$/.test(host)) return '';
  return /^(localhost|127\.|\[::1\]|192\.168\.|10\.)/.test(host) ? '' : host.replace(/^www\./, '');
}

/** Story is a 1080 by 1920 PNG, square a 1080 by 1080 PNG, print an A3 SVG with all Latin lettering as outlines. */
export async function exportPoster(kind: PosterKind, options: PosterOptions): Promise<Blob> {
  const svg = new Blob([composePoster(await loadFaces(), kind, options, siteAddress())], { type: 'image/svg+xml' });
  if (kind === 'print') return svg;

  const { w, h } = SPECS[kind];
  const url = URL.createObjectURL(svg);
  try {
    const image = new Image(w, h);
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const pen = canvas.getContext('2d');
    if (!pen) throw new Error('This browser could not draw the poster.');
    pen.drawImage(image, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('This browser could not save the poster.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
