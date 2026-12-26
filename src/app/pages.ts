// The four pages a search engine or a shared link may land on. The build writes a file for each (scripts/pages-plugin.ts), and the app takes its titles from here.
// The paragraphs repeat only what the page itself shows. tests/e2e/pages.spec.ts holds them against the drawn page.
import { BRAND } from '../brand.ts';

export interface RealPage { path: string; title: string; description: string }

const HOME: RealPage = {
  path: '/', title: `Rep record maps | ${BRAND.fullName}`,
  description: 'See the most reps you have done at every weight in Hevy, what you did lately and the day you first got there. Try the sample without an account. Independent and read-only.',
};
const HOW: RealPage = {
  path: '/how', title: `How to read a rep record map | ${BRAND.fullName}`,
  description: 'One set of 40 kg × 12 also covers less weight and fewer reps. See how sets join into a coastline, and what blue, green and blank mean.',
};
const LIFTS: RealPage = {
  path: '/sample/lifts', title: `Sample: every lift on one map | ${BRAND.fullName}`,
  description: "One real lifter's log drawn as a coastline, with one stretch for each lift. Play the timeline to watch it grow.",
};
const LIFT: RealPage = {
  path: '/sample/lifts/lat-pulldown-cable', title: `Sample: a lat pulldown map | ${BRAND.fullName}`,
  description: 'Every set of one lift by weight and reps, with the date each best was first reached.',
};
export const PAGES: readonly RealPage[] = [HOME, HOW, LIFTS, LIFT];
export const pageAt = (path: string): RealPage | undefined => PAGES.find(page => page.path === path);

/** Every other address: the app without a page of its own, which search engines are asked to leave out. */
export const APP: Omit<RealPage, 'path'> = {
  title: BRAND.fullName,
  description: 'A map of how far each lift has reached. Independent and read-only.',
};

export const SHARE = {
  file: '/share-2.jpg', width: 1200, height: 630,
  alt: 'Map of one lift by weight and reps: a blue area done lately, a green area done before, and open ground never done.',
} as const;

export const LEDE = 'Hevy lists your heaviest weight for each rep count. This draws those records as one shape, with the date you reached each part and how much of it you matched lately.';

/** What the map tells, on the start page. The second item is followed there by the count of the sample. */
export const TELLS = {
  record: ['Every rep record', 'A rep record, or rep PR, is the most reps you have done at a weight or heavier. The thick line joins them all. An estimated one-rep max keeps a single number.'],
  notices: ['What it notices', 'In this sample, '],
  lately: ['What you did lately', 'Blue is the last 14 to 28 days, set by how often you train the lift. Green was reached before that.'],
} as const;

/** What quietWords says of the sample. A unit test counts it again. */
export const SAMPLE_GROUND = '311 sessions took new ground. In 41 of them, none of those sets was a new best for weight, set volume or estimated max.';

export interface PageText {
  h1: string;
  paragraphs: readonly string[];
  /** What the other pages call it in their links. */
  link: string;
}
export const TEXTS: Readonly<Record<string, PageText>> = {
  [HOME.path]: {
    h1: 'A map of how far each lift has reached.', link: 'Start page',
    paragraphs: [
      LEDE,
      TELLS.record[1],
      TELLS.notices[1] + SAMPLE_GROUND,
      TELLS.lately[1],
    ],
  },
  [HOW.path]: {
    h1: 'How it works', link: 'How it works',
    paragraphs: [
      'One rule draws every map. If you lifted a weight for some reps, you have also shown you can do less weight, or fewer reps, or both.',
      'Weight runs across, reps run up. A set reaches its own spot and everything below and to the left of it. Together the sets make a staircase. Its edge is the high-water mark. It moves out when a set lands past it, and never back.',
      'Lately (blue): matched or beaten lately. Before (green): reached before, not lately. Never done (open ground): no set has matched it yet.',
      'A set is new ground when no earlier set matched or beat both its weight and its reps. Many lifters call this a rep PR. The app is stricter at the start: it waits until a lift was trained on 3 earlier days.',
    ],
  },
  [LIFTS.path]: {
    h1: '17 of 19 lifts done lately.', link: 'Sample: every lift on one map',
    paragraphs: [
      "One real lifter's log to 24 Dec 2026. Each stretch of coast is one lift. The further it runs from the middle bar, the more reps.",
      '8 matched or beat a best in the last 14 days.',
      'Latest new ground: Triceps Rope Pushdown, 40 kg × 20, on 21 Dec 2026.',
    ],
  },
  [LIFT.path]: {
    h1: 'Lat Pulldown (Cable)', link: 'Sample: a lat pulldown map',
    paragraphs: [
      "One real lifter's log to 24 Dec 2026. Best: 70 kg × 6, 65 kg × 15, 40 kg × 25. Lately, 14 days: up to 50 kg × 15.",
      'Weight goes right, reps go up. One set also covers everything lighter with fewer reps. Put all the sets together and you get the thick line, the high-water mark. It only moves outwards.',
      '629 sets on 210 training days since 28 Feb 2024. The high-water mark last moved on 11 Aug 2026, with 65 kg × 15.',
    ],
  },
};
