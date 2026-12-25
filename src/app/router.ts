export type Page = 'landing' | 'session' | 'lifts' | 'lift' | 'how' | 'data' | 'privacy' | 'missing';

export interface Route {
  page: Page;
  /** Addresses under /sample show the sample lifter, so a link or a reload stays in the sample. */
  sample: boolean;
  /** Workout id, or the lift's name in the address. */
  id?: string;
  /** Date on the timeline, as YYYY-MM-DD. */
  on?: string;
}

const PLAIN = new Map<string, Page>(
  (['session', 'lifts', 'how', 'data', 'privacy'] as const).map(page => [page, page]),
);

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/**
 * The host records every path and query, so for a connected account anything about the training goes after a `#`,
 * which browsers never send: /session#<id>, /lifts#<lift>?on=<date>. The sample has nothing to protect and keeps plain paths.
 */
export function parseRoute(url: Pick<URL, 'pathname' | 'searchParams' | 'hash'>): Route {
  const parts = url.pathname.split('/').filter(Boolean).map(decode);
  const sample = parts[0] === 'sample';
  if (sample) parts.shift();
  if (!sample) {
    const page = parts.length === 0 ? 'landing' : parts.length === 1 ? PLAIN.get(parts[0]!) ?? 'missing' : 'missing';
    const [place = '', query] = url.hash.slice(1).split('?');
    const id = decode(place);
    const on = new URLSearchParams(query).get('on') ?? undefined;
    if (page === 'session') return id ? { page, sample, id } : { page, sample };
    if (page === 'lifts') return id ? { page: 'lift', sample, id, on } : { page, sample, on };
    return { page, sample };
  }
  const [first, id, ...rest] = parts;
  const on = url.searchParams.get('on') ?? undefined;
  if (rest.length > 0) return { page: 'missing', sample };
  if (first === undefined) return { page: 'session', sample };
  if (id !== undefined) {
    if (first === 'session') return { page: 'session', sample, id };
    if (first === 'lifts') return { page: 'lift', sample, id, on };
    return { page: 'missing', sample };
  }
  const page = PLAIN.get(first) ?? 'missing';
  return page === 'lifts' ? { page, sample, on } : { page, sample };
}

export function hrefOf({ page, sample, id, on }: Route): string {
  const query = on ? `?on=${encodeURIComponent(on)}` : '';
  if (!sample && page !== 'landing' && page !== 'missing') {
    const after = `${encodeURIComponent(id ?? '')}${query}`;
    return `/${page === 'lift' ? 'lifts' : page}${after && `#${after}`}`;
  }
  const base = '/sample';
  switch (page) {
    case 'landing': return '/';
    case 'missing': return '/';
    case 'lift': return `${base}/lifts/${encodeURIComponent(id ?? '')}${query}`;
    case 'session': return id ? `${base}/session/${encodeURIComponent(id)}` : `${base}/session`;
    default: return `${base}/${page}${query}`;
  }
}

/** Letters and digits of any script are kept, so every lift has a readable address. */
export function slug(title: string): string {
  const words = title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-');
  return [...words].slice(0, 60).join('').replace(/^-+|-+$/g, '') || 'lift';
}

/** Two lifts can share a name. The one logged first keeps the plain address. */
export function slugs(lifts: { key: string; title: string; firstT: number }[]): Map<string, string> {
  const taken = new Set<string>();
  const found = new Map<string, string>();
  for (const { key, title } of [...lifts].sort((a, b) => a.firstT - b.firstT || (a.key < b.key ? -1 : 1))) {
    const base = slug(title);
    let next = base;
    for (let n = 2; taken.has(next); n++) next = `${base}-${n}`;
    taken.add(next);
    found.set(key, next);
  }
  return found;
}
