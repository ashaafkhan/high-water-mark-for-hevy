/**
 * What only the person who runs the app can decide. Null or false means not decided yet, and the privacy page says so.
 * Until everything `legalGaps` checks is filled in, the server keeps connecting closed on every deployed site.
 */
export const LEGAL: {
  updated: string;
  operator: string | null;
  contact: string | null;
  hostRegion: string | null;
  logPeriod: string | null;
  /** True once Vercel's "improve models with my data" is off for the account, with the date on record. */
  trainingOff: boolean;
  /** The lawful basis for each purpose, as proposed in docs/PRIVACY-DRAFT.md. A person has to confirm them. */
  basis: { account: string; records: string; confirmed: boolean };
} = {
  updated: '26 Dec 2026',
  operator: 'Ashaaf Khan',
  contact: 'ashaaf92@gmail.com',
  hostRegion: 'Frankfurt, Germany',
  logPeriod: null,
  trainingOff: true,
  basis: { account: 'performing our agreement with you', records: 'our legitimate interest in a safe service', confirmed: true },
};

/** What is still missing before real accounts may connect. */
export function legalGaps(legal: typeof LEGAL = LEGAL): string[] {
  return [!legal.operator && 'operator', !legal.contact && 'contact', !legal.trainingOff && 'trainingOff', !legal.basis.confirmed && 'basis.confirmed'].filter(gap => gap !== false);
}
