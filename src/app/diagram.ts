import { svg } from './dom';

const X = (column: number) => 14 + column * 21;
const Y = (rep: number) => 118 - rep * 13;

/** Invented sets, drawn by hand to teach the rule. Heights are reps in each of five columns. */
export function diagram(label: string, sets: [number, number][], reached: number[], tide: number[]): SVGElement {
  const stair = (heights: number[]) => `M${X(0)} ${Y(heights[0]!)}${heights.filter(r => r > 0).map((r, i) => `V${Y(r)}H${X(i + 1)}`).join('')}V${Y(0)}`;
  const filled = (heights: number[]) => `${stair(heights)}H${X(0)}Z`;
  return svg('svg', { viewBox: '0 0 132 132', class: 'diagram', role: 'img', 'aria-label': label },
    svg('path', { class: 'dg-land', d: `M${X(0)} ${Y(8)}H${X(5)}V${Y(0)}H${X(0)}Z` }),
    svg('path', { class: 'dg-shore', d: filled(reached) }),
    tide.some(r => r > 0) && svg('path', { class: 'dg-tide', d: filled(tide) }),
    svg('path', { class: 'dg-mark', d: stair(reached) }),
    sets.map(([column, reps]) => svg('circle', { class: 'dg-set', cx: X(column) + 10.5, cy: Y(reps) + 6.5, r: 3.6 })),
    svg('path', { class: 'dg-frame', d: `M${X(0)} ${Y(8)}V${Y(0)}H${X(5)}` }),
    svg('path', { class: 'dg-bar', d: `M${X(0)} 121H${X(1)}M${X(2)} 121H${X(3)}M${X(4)} 121H${X(5)}` }));
}

/** The rule itself, on How it works and under every map of one lift. */
export const oneSet = () => diagram('One set reaches every lighter weight and lower rep count.', [[2, 5]], [5, 5, 5, 0, 0], [0]);
