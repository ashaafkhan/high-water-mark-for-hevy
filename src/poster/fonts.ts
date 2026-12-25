// Reads WOFF files and turns text into outlines, so a poster looks the same on every device and at every print shop.

import { NeedsConnection } from './share';

export type FaceName = 'sans' | 'bold' | 'slant';

interface Glyph { commands: string[]; coords: number[] }
interface Font { unitsPerEm: number; glyphOf(code: number): number; advance(glyph: number): number; outline(glyph: number): Glyph; kern(left: number, right: number): number }
/** Files are tried in order: basic Latin first, then extended Latin. */
export type Face = Font[];
export type Faces = Record<FaceName, Face>;

const FILES: Record<FaceName, (() => Promise<{ default: string }>)[]> = {
  sans: [
    () => import('@fontsource/barlow-condensed/files/barlow-condensed-latin-500-normal.woff?url'),
    () => import('@fontsource/barlow-condensed/files/barlow-condensed-latin-ext-500-normal.woff?url'),
  ],
  bold: [
    () => import('@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff?url'),
    () => import('@fontsource/barlow-condensed/files/barlow-condensed-latin-ext-700-normal.woff?url'),
  ],
  slant: [
    () => import('@fontsource/libre-caslon-text/files/libre-caslon-text-latin-400-italic.woff?url'),
    () => import('@fontsource/libre-caslon-text/files/libre-caslon-text-latin-ext-400-italic.woff?url'),
  ],
};

let loading: Promise<Faces> | null = null;

/** Fetched on the first export only. A failed load is not remembered, so the next try starts again. */
export function loadFaces(): Promise<Faces> {
  loading ??= (async () => {
    const face = (name: FaceName) => Promise.all(FILES[name].map(async file => {
      const bytes = await file().then(({ default: url }) => fetch(url)).then(response => {
        if (!response.ok) throw new Error(`Status ${response.status}`);
        return response.arrayBuffer();
      }).catch((cause: unknown) => { throw new NeedsConnection('The poster lettering could not be fetched.', { cause }); });
      return parseWoff(bytes);
    }));
    const [sans, bold, slant] = await Promise.all([face('sans'), face('bold'), face('slant')]);
    return { sans, bold, slant };
  })().catch(error => { loading = null; throw error; });
  return loading;
}

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
}

const tagAt = (view: DataView, at: number) => String.fromCharCode(...[0, 1, 2, 3].map(i => view.getUint8(at + i)));

export async function parseWoff(buffer: ArrayBuffer): Promise<Font> {
  const head = new DataView(buffer);
  if (tagAt(head, 0) !== 'wOFF') throw new Error('Not a WOFF file.');
  const tables = new Map<string, DataView>();
  await Promise.all(Array.from({ length: head.getUint16(12) }, async (_, i) => {
    const at = 44 + i * 20;
    const [offset, packed, full] = [head.getUint32(at + 4), head.getUint32(at + 8), head.getUint32(at + 12)];
    const bytes = new Uint8Array(buffer, offset, packed);
    tables.set(tagAt(head, at), packed < full ? new DataView(await inflate(bytes)) : new DataView(buffer, offset, packed));
  }));
  const table = (tag: string) => {
    const view = tables.get(tag);
    if (!view) throw new Error(`Font table ${tag} is missing.`);
    return view;
  };

  const longOffsets = table('head').getInt16(50) === 1;
  const metricCount = table('hhea').getUint16(34);
  const [glyf, loca, hmtx] = [table('glyf'), table('loca'), table('hmtx')];
  const offsetOf = (g: number) => longOffsets ? loca.getUint32(g * 4) : loca.getUint16(g * 2) * 2;
  const outlines = new Map<number, Glyph>();
  const kerning = tables.has('GPOS') ? readKerning(table('GPOS')) : () => 0;

  return {
    unitsPerEm: table('head').getUint16(18),
    glyphOf: readCmap(table('cmap')),
    advance: g => hmtx.getUint16(Math.min(g, metricCount - 1) * 4),
    outline(g) {
      let glyph = outlines.get(g);
      if (!glyph) outlines.set(g, glyph = readGlyph(glyf, offsetOf, g));
      return glyph;
    },
    kern: kerning,
  };
}

/** Format 4 covers every character these fonts hold. */
function readCmap(view: DataView): (code: number) => number {
  for (let i = 0; i < view.getUint16(2); i++) {
    const at = view.getUint32(4 + i * 8 + 4);
    if (view.getUint16(at) !== 4) continue;
    const twice = view.getUint16(at + 6);
    const [ends, starts, deltas, ranges] = [at + 14, at + 16 + twice, at + 16 + twice * 2, at + 16 + twice * 3];
    return code => {
      if (code > 0xffff) return 0;
      for (let s = 0; s < twice; s += 2) {
        if (view.getUint16(ends + s) < code) continue;
        const start = view.getUint16(starts + s);
        if (start > code) return 0;
        const range = view.getUint16(ranges + s);
        const delta = view.getUint16(deltas + s);
        if (range === 0) return (code + delta) & 0xffff;
        const glyph = view.getUint16(ranges + s + range + (code - start) * 2);
        return glyph && (glyph + delta) & 0xffff;
      }
      return 0;
    };
  }
  throw new Error('Font has no readable character map.');
}

function readGlyph(view: DataView, offsetOf: (g: number) => number, g: number): Glyph {
  const out: Glyph = { commands: [], coords: [] };
  let at = offsetOf(g);
  if (at === offsetOf(g + 1)) return out;
  const contours = view.getInt16(at);
  at += 10;

  if (contours < 0) {
    for (let more = true; more;) {
      const flags = view.getUint16(at);
      const part = readGlyph(view, offsetOf, view.getUint16(at + 2));
      const words = (flags & 1) !== 0;
      const dx = words ? view.getInt16(at + 4) : view.getInt8(at + 4);
      const dy = words ? view.getInt16(at + 6) : view.getInt8(at + 5);
      at += words ? 8 : 6;
      const f2 = () => { at += 2; return view.getInt16(at - 2) / 16384; };
      let [a, b, c, d] = [1, 0, 0, 1];
      if (flags & 8) a = d = f2();
      else if (flags & 0x40) { a = f2(); d = f2(); }
      else if (flags & 0x80) { a = f2(); b = f2(); c = f2(); d = f2(); }
      out.commands.push(...part.commands);
      for (let i = 0; i < part.coords.length; i += 2) {
        const [x, y] = [part.coords[i]!, part.coords[i + 1]!];
        out.coords.push(a * x + c * y + dx, b * x + d * y + dy);
      }
      more = (flags & 0x20) !== 0;
    }
    return out;
  }

  const ends = Array.from({ length: contours }, (_, i) => view.getUint16(at + i * 2));
  at += contours * 2;
  at += 2 + view.getUint16(at);
  const count = ends.at(-1)! + 1;
  const flags: number[] = [];
  while (flags.length < count) {
    const flag = view.getUint8(at++);
    flags.push(flag);
    if (flag & 8) for (let n = view.getUint8(at++); n > 0; n--) flags.push(flag);
  }
  const readAxis = (short: number, same: number) => {
    let value = 0;
    return flags.map(flag => {
      if (flag & short) value += flag & same ? view.getUint8(at++) : -view.getUint8(at++);
      else if (!(flag & same)) { value += view.getInt16(at); at += 2; }
      return value;
    });
  };
  const xs = readAxis(2, 16);
  const ys = readAxis(4, 32);

  let first = 0;
  for (const end of ends) {
    const points = Array.from({ length: end - first + 1 }, (_, i) => ({ x: xs[first + i]!, y: ys[first + i]!, on: (flags[first + i]! & 1) !== 0 }));
    first = end + 1;
    if (points.length < 2) continue;
    const middle = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, on: true });
    const startAt = points.findIndex(p => p.on);
    const ring = startAt < 0 ? [middle(points[0]!, points.at(-1)!), ...points] : [...points.slice(startAt), ...points.slice(0, startAt)];
    out.commands.push('M');
    out.coords.push(ring[0]!.x, ring[0]!.y);
    for (let i = 1; i <= ring.length; i++) {
      const p = ring[i % ring.length]!;
      if (p.on) {
        if (i < ring.length) { out.commands.push('L'); out.coords.push(p.x, p.y); }
        continue;
      }
      const next = ring[(i + 1) % ring.length]!;
      const to = next.on ? next : middle(p, next);
      out.commands.push('Q');
      out.coords.push(p.x, p.y, to.x, to.y);
      if (next.on) i++;
    }
    out.commands.push('Z');
  }
  return out;
}

/** Pair kerning from the GPOS table, first match wins. */
function readKerning(view: DataView): (left: number, right: number) => number {
  const u16 = (at: number) => view.getUint16(at);
  const [features, lookups] = [u16(6), u16(8)];
  const subtables = new Set<number>();
  for (let i = 0; i < u16(features); i++) {
    const record = features + 2 + i * 6;
    if (tagAt(view, record) !== 'kern') continue;
    const feature = features + u16(record + 4);
    for (let j = 0; j < u16(feature + 2); j++) {
      const lookup = lookups + u16(lookups + 2 + u16(feature + 4 + j * 2) * 2);
      for (let k = 0; k < u16(lookup + 4); k++) {
        let at = lookup + u16(lookup + 6 + k * 2);
        let type = u16(lookup);
        if (type === 9) { type = u16(at + 2); at += view.getUint32(at + 4); }
        if (type === 2) subtables.add(at);
      }
    }
  }

  const coverageIndex = (at: number, glyph: number): number => {
    for (let i = 0; i < u16(at + 2); i++) {
      if (u16(at) === 1) {
        if (u16(at + 4 + i * 2) === glyph) return i;
        continue;
      }
      const range = at + 4 + i * 6;
      if (glyph >= u16(range) && glyph <= u16(range + 2)) return u16(range + 4) + glyph - u16(range);
    }
    return -1;
  };
  const classOf = (at: number, glyph: number): number => {
    if (u16(at) === 1) {
      const i = glyph - u16(at + 2);
      return i >= 0 && i < u16(at + 4) ? u16(at + 6 + i * 2) : 0;
    }
    for (let i = 0; i < u16(at + 2); i++) {
      const range = at + 4 + i * 6;
      if (glyph >= u16(range) && glyph <= u16(range + 2)) return u16(range + 4);
    }
    return 0;
  };
  const bytesIn = (format: number) => { let n = 0; for (let f = format; f; f >>= 1) n += (f & 1) * 2; return n; };

  const find = (left: number, right: number): number => {
    for (const at of subtables) {
      const index = coverageIndex(at + u16(at + 2), left);
      const [first, second] = [u16(at + 4), u16(at + 6)];
      if (index < 0 || !(first & 4)) continue;
      const advanceAt = bytesIn(first & 3);
      const size = bytesIn(first) + bytesIn(second);
      if (u16(at) === 1) {
        const set = at + u16(at + 10 + index * 2);
        for (let i = 0; i < u16(set); i++) {
          const pair = set + 2 + i * (2 + size);
          if (u16(pair) === right) return view.getInt16(pair + 2 + advanceAt);
        }
      } else {
        const row = classOf(at + u16(at + 8), left);
        const column = classOf(at + u16(at + 10), right);
        return view.getInt16(at + 16 + (row * u16(at + 14) + column) * size + advanceAt);
      }
    }
    return 0;
  };
  const cache = new Map<number, number>();
  return (left, right) => {
    const key = left * 65536 + right;
    let value = cache.get(key);
    if (value === undefined) cache.set(key, value = find(left, right));
    return value;
  };
}

// ---------- Text ----------

interface Placed { font: Font; glyph: number; x: number }
export interface Line { width: number; placed: Placed[] }

/** Null when a character is missing from the face. */
export function layout(face: Face, text: string, size: number, track = 0): Line | null {
  const placed: Placed[] = [];
  let x = 0;
  let before: Placed | undefined;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const font = face.find(f => f.glyphOf(code) > 0);
    if (!font) return null;
    const glyph = font.glyphOf(code);
    const scale = size / font.unitsPerEm;
    if (before?.font === font) x += font.kern(before.glyph, glyph) * scale;
    before = { font, glyph, x };
    placed.push(before);
    x += font.advance(glyph) * scale + track;
  }
  return { width: Math.max(0, x - (placed.length ? track : 0)), placed };
}

export function outlinePath(line: Line, size: number, x: number, y: number, digits: number): string {
  const factor = 10 ** digits;
  const round = (n: number) => String(Math.round(n * factor) / factor);
  let d = '';
  for (const { font, glyph, x: dx } of line.placed) {
    const { commands, coords } = font.outline(glyph);
    const scale = size / font.unitsPerEm;
    let i = 0;
    for (const command of commands) {
      d += command;
      for (let n = command === 'Q' ? 2 : command === 'Z' ? 0 : 1; n > 0; n--, i += 2) {
        d += `${round(x + dx + coords[i]! * scale)} ${round(y - coords[i + 1]! * scale)}${n > 1 ? ' ' : ''}`;
      }
    }
  }
  return d;
}
