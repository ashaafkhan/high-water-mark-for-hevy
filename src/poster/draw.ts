// A small SVG writer. All lettering goes down as outlines; nothing else in the poster code touches markup.
import { layout, outlinePath, type FaceName, type Faces } from './fonts';

export interface Box { x: number; y: number; w: number; h: number }
export interface Lettering {
  face?: FaceName; size: number; fill: string; anchor?: 'start' | 'middle' | 'end'; track?: number;
  /** Degrees around (x, y). */
  rotate?: number;
  /** Colour of a border drawn behind the letters, to lift them off lines. */
  halo?: string;
}
type Attributes = Record<string, string | number | undefined>;

/** Removes what XML does not allow, and the invisible marks that can reorder text. */
export function clean(text: string): string {
  return text.replace(/\p{Surrogate}/gu, '\ufffd').normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufffe\uffff]+/g, ' ')
    .replace(/[^\S\u00a0]+/g, ' ').trim();
}
export const escape = (text: string) => clean(text)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const graphemes = (text: string) => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), s => s.segment);
const FALLBACK = 'system-ui, sans-serif';
let pen: CanvasRenderingContext2D | null | undefined;

/** Scripts outside Latin use the device's own font, so their width is asked of the browser. */
function fallbackWidth(text: string, size: number): number {
  if (typeof document !== 'undefined') pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return graphemes(text).length * size;
  pen.font = `700 ${size}px ${FALLBACK}`;
  return pen.measureText(text).width;
}

export class Sheet {
  private parts: string[] = [];
  private defs: string[] = [];
  private factor: number;
  constructor(readonly w: number, readonly h: number, readonly faces: Faces, private digits: number) { this.factor = 10 ** digits; }

  n(value: number): string { return String(Math.round(value * this.factor) / this.factor); }

  private put(tag: string, attributes: Attributes) {
    let s = `<${tag}`;
    for (const [name, value] of Object.entries(attributes)) {
      if (value === undefined) continue;
      // Line weights and opacity need a finer step than positions.
      const number = typeof value === 'number' && (name === 'opacity' || name.startsWith('stroke-')) ? String(Math.round(value * 100) / 100) : null;
      s += ` ${name}="${number ?? (typeof value === 'number' ? this.n(value) : value)}"`;
    }
    this.parts.push(`${s}/>`);
  }

  rect(b: Box, attributes: Attributes) { this.put('rect', { x: b.x, y: b.y, width: b.w, height: b.h, ...attributes }); }
  circle(cx: number, cy: number, r: number, attributes: Attributes) { this.put('circle', { cx, cy, r, ...attributes }); }
  path(d: string, attributes: Attributes) { if (d) this.put('path', { d, ...attributes }); }
  lines(segments: [number, number, number, number][], attributes: Attributes) {
    this.path(segments.map(([a, b, c, d]) => `M${this.n(a)} ${this.n(b)}L${this.n(c)} ${this.n(d)}`).join(''), attributes);
  }

  /** Everything `draw` adds is cut to the path. */
  clip(d: string, draw: () => void) {
    const id = `c${this.defs.length}`;
    this.defs.push(`<clipPath id="${id}"><path d="${d}"/></clipPath>`);
    this.parts.push(`<g clip-path="url(#${id})">`);
    draw();
    this.parts.push('</g>');
  }

  boxPath(b: Box): string { return `M${this.n(b.x)} ${this.n(b.y)}h${this.n(b.w)}v${this.n(b.h)}h${this.n(-b.w)}z`; }
  /** The same box drawn the other way round, which cuts it out of the one around it. */
  holePath(b: Box): string { return `M${this.n(b.x)} ${this.n(b.y)}v${this.n(b.h)}h${this.n(b.w)}v${this.n(-b.h)}z`; }

  measure(text: string, { face = 'sans', size, track }: Pick<Lettering, 'face' | 'size' | 'track'>): number {
    const s = clean(text);
    return layout(this.faces[face], s, size, track)?.width ?? fallbackWidth(s, size);
  }

  /** (x, y) is on the baseline. Returns the width. */
  text(text: string, x: number, y: number, o: Lettering): number {
    const s = clean(text);
    const line = layout(this.faces[o.face ?? 'sans'], s, o.size, o.track);
    const width = line?.width ?? fallbackWidth(s, o.size);
    const left = x - (o.anchor === 'middle' ? width / 2 : o.anchor === 'end' ? width : 0);
    const transform = o.rotate ? `rotate(${o.rotate} ${this.n(x)} ${this.n(y)})` : undefined;
    const halo = { fill: o.halo, stroke: o.halo, 'stroke-width': o.size * 0.3, 'stroke-linejoin': 'round' };
    if (line) {
      const d = outlinePath(line, o.size, left, y, this.digits);
      if (o.halo) this.path(d, { ...halo, transform });
      this.path(d, { fill: o.fill, transform });
      return width;
    }
    const write = (attributes: Attributes) => {
      this.put('text', { x: left, y, 'font-family': FALLBACK, 'font-size': o.size, 'font-weight': o.face === 'bold' ? '700' : '500', transform, ...attributes });
      this.parts.push(`${this.parts.pop()!.slice(0, -2)}>${escape(s)}</text>`);
    };
    if (o.halo) write(halo);
    write({ fill: o.fill });
    return width;
  }

  /** Breaks at spaces, then inside words that are too long. The last line ends in an ellipsis when text is left over. */
  wrap(text: string, width: number, maxLines: number, o: Pick<Lettering, 'face' | 'size' | 'track'>): string[] {
    const fits = (s: string) => this.measure(s, o) <= width;
    const lines: string[] = [];
    let line = '';
    for (const word of clean(text).split(' ')) {
      if (lines.length > maxLines) break;
      if (fits(line ? `${line} ${word}` : word)) { line = line ? `${line} ${word}` : word; continue; }
      if (line) lines.push(line);
      line = word;
      if (fits(word)) continue;
      line = '';
      for (const g of graphemes(word)) {
        if (line && !fits(line + g)) { lines.push(line); line = ''; if (lines.length > maxLines) break; }
        line += g;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    const last = graphemes(kept.at(-1)!);
    while (last.length > 1 && !fits(`${last.join('').trimEnd()}\u2026`)) last.pop();
    kept[maxLines - 1] = `${last.join('').trimEnd()}\u2026`;
    return kept;
  }

  /** The largest of the given sizes at which the text needs no broken word and at most `maxLines`. Failing that, the smallest size, one more line and an ellipsis if need be. */
  fit(text: string, width: number, maxLines: number, sizes: number[], face: FaceName): { lines: string[]; size: number } {
    for (const size of sizes) {
      if (clean(text).split(' ').some(word => this.measure(word, { face, size }) > width)) continue;
      const lines = this.wrap(text, width, maxLines + 1, { face, size });
      if (lines.length <= maxLines) return { lines, size };
    }
    const size = sizes.at(-1)!;
    return { lines: this.wrap(text, width, maxLines + 1, { face, size }), size };
  }

  finish(size: string, title: string, description: string): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 ${this.w} ${this.h}" role="img"><title>${escape(title)}</title><desc>${escape(description)}</desc>`
      + `<defs>${this.defs.join('')}</defs>${this.parts.join('')}</svg>`;
  }
}

/** Part of an edge: from x0 to x1 it stands at height h, in drawing units above the base. */
export interface Step { x0: number; x1: number; h: number }

/** A staircase with softened corners. `up` is -1 when height goes up the page, 1 when it goes down. `lastFall` returns it to the base at the end. */
export function stairs(sheet: Sheet, steps: Step[], base: number, up: -1 | 1, radius: number, closed: boolean, lastFall = true): string {
  if (!steps.length) return '';
  const y = (h: number) => base + up * h;
  const points: [number, number][] = [[steps[0]!.x0, y(steps[0]!.h)]];
  steps.forEach((step, i) => {
    const next = steps[i + 1]?.h ?? (lastFall ? 0 : step.h);
    if (Math.abs(next - step.h) < 1e-6) {
      if (i === steps.length - 1) points.push([step.x1, y(step.h)]);
    } else points.push([step.x1, y(step.h)], [step.x1, y(next)]);
  });
  const n = (v: number) => sheet.n(v);
  let d = `M${n(points[0]![0])} ${n(points[0]![1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, q, c] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const [before, after] = [Math.hypot(q[0] - a[0], q[1] - a[1]), Math.hypot(c[0] - q[0], c[1] - q[1])];
    const r = Math.min(radius, before / 2, after / 2);
    d += `L${n(q[0] + (a[0] - q[0]) * r / before)} ${n(q[1] + (a[1] - q[1]) * r / before)}`
      + `Q${n(q[0])} ${n(q[1])} ${n(q[0] + (c[0] - q[0]) * r / after)} ${n(q[1] + (c[1] - q[1]) * r / after)}`;
  }
  const end = points.at(-1)!;
  d += `L${n(end[0])} ${n(end[1])}`;
  return closed ? `${d}L${n(steps.at(-1)!.x1)} ${n(base)}L${n(steps[0]!.x0)} ${n(base)}Z` : d;
}

export function mix(a: string, b: string, t: number): string {
  const parts = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const to = parts(b);
  return `#${parts(a).map((v, i) => Math.round(v + (to[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`;
}
