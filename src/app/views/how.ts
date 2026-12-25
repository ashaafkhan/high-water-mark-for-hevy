import type { Context, View } from '../context';
import { h, svg, type Child } from '../dom';
import { heading } from '../parts';
import { hrefOf } from '../router';

const X = (column: number) => 14 + column * 21;
const Y = (rep: number) => 118 - rep * 13;

/** Invented sets, drawn by hand to teach the rule. Heights are reps in each of five columns. */
function diagram(label: string, sets: [number, number][], reached: number[], tide: number[]): SVGElement {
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

const step = (picture: SVGElement, title: string, text: string) => h('li', {}, picture, h('h2', {}, title), h('p', {}, text));
const part = (title: string, ...body: Child[]) => h('section', {}, h('h2', {}, title), body);
const p = (...text: Child[]) => h('p', {}, ...text);

export function howView(ctx: Context): View {
  const { sample } = ctx.route;
  return {
    title: 'How it works',
    main: [h('div', { class: 'reading wide' },
      heading('How it works'),
      h('p', { class: 'lede' }, 'One rule draws every map. If you lifted a weight for some reps, you have also shown you can do less weight, or fewer reps, or both.'),
      h('ol', { class: 'diagrams' },
        step(diagram('One set reaches every lighter weight and lower rep count.', [[2, 5]], [5, 5, 5, 0, 0], [0]), 'One set', 'Weight runs across, reps run up. A set reaches its own spot and everything below and to the left of it.'),
        step(diagram('Several sets together make a staircase.', [[0, 8], [2, 5], [4, 2], [1, 4]], [8, 5, 5, 2, 2], [0]), 'All sets', 'Together the sets make a staircase. Its edge is the high-water mark. It moves out when a set lands past it, and never back.'),
        step(diagram('Recent sets cover part of the reached ground in blue.', [[2, 5], [0, 8], [4, 2], [1, 4], [3, 2]], [8, 5, 5, 2, 2], [4, 4, 2, 2, 0]), 'Recent sets', 'The tide is the same rule with recent sets only. It goes out in a break and comes back with training.')),
      h('div', { class: 'parts' },
      part('Three kinds of ground',
        h('dl', { class: 'terms' },
          h('div', {}, h('dt', { class: 'term-tide' }, 'Blue water'), h('dd', {}, 'Matched or beaten lately, by the rule below. This is the tide.')),
          h('div', {}, h('dt', { class: 'term-shore' }, 'Green foreshore'), h('dd', {}, 'Reached before, not lately. The log does not say whether you could still do it.')),
          h('div', {}, h('dt', { class: 'term-land' }, 'Buff land'), h('dd', {}, 'Never done. That is a fact about the log, not a suggestion.'))),
        p('Magenta means new ground, and nothing else.')),
      part('How far back the tide looks',
        p('Each lift has its own window: twice the usual number of days between its sessions, never under 14 and never over 28. Usual means the median, so one long break does not stretch it. Until a second training day there is no gap to go by, and the window is 28 days. The page of each lift states its window.')),
      part('New ground',
        p('A set is new ground when no earlier set matched or beat both its weight and its reps. The app calls it only after a lift was trained on 3 earlier days, because at the start almost every set would count.'),
        p('"Equalled", in the list of a session, means as many reps as had ever been done at that weight or heavier. "Old best matched or beaten" means one of the harder sets that day matched or beat a set that was on the edge of the map when it was done, on the date shown.')),
      part('Just past the mark',
        p('The page of each lift lists a few combinations that were never done. Each is one rep more than the most so far at that weight or heavier, and lies within one weight step and three reps of a set from the last three training days, the closest first. When those sets were well inside the mark, the list is empty. They are facts about the log. Whether to try them is not something the app can know.')),
      part('All lifts as one coast',
        p('The lifts in use lie side by side along the water. The bar in the middle has one block for each weight, lightest on the left, and reps count outwards from it on both sides. The picture keeps the lifts in use at the end of the timeline when the date is moved back. A sum over several lifts would mean little, so there is none.')),
      part('Resting and retired',
        p('A lift is resting when its tide has run out. It is retired when it was not done for 60 days or more while you kept training. For that count, any single gap in training adds 14 days at most, so a holiday does not retire a lift.')),
      part('Breaks',
        p('A break is 14 days or more between two sessions, whatever was in them. Days are counted from the last session before to the first one after.')),
      part('Which sets count',
        p('Normal, drop and failure sets with a weight above zero and at least one rep. Warm-ups never count.'),
        p('Bodyweight, timed and distance work has no weight to map. Assisted lifts are left out because a lower number is harder there, so the map would read backwards. These are listed under the maps with the reason.'),
        p('A set more than 1.6 times heavier than everything before it, with no later set near it, is marked as a possible typo. You can hide any set. Hiding changes this app only and never edits Hevy.')),
      part('Reading a map with care',
        p('Weight columns are evenly spaced, although the steps between weights are not. A wide map means many different weights, not more strength. Counts of weight and rep combinations are for comparing a lift with itself.'),
        p('Machines differ. The same number on another machine, or in another gym, can be a different load. The app cannot see that.'),
        p('The maps show what was logged. They do not say why it changed, how ready you are, or what to do next. They give no medical advice, and never compare you with anyone else.')),
      part('Moving around a map',
        p('Tap or click a spot to read it. On a crowded map, pinch, double-tap or use the wheel to zoom, and slide a finger to move the crosshair. On a keyboard, the arrow keys move between spots, plus and minus zoom, and 0 shows the whole map. On the page of a lift, buttons move the picked spot one step at a time, and the map can be read as a table.')),
      ),
      h('p', {}, h('a', { href: hrefOf({ page: 'data', sample }), class: 'link' }, 'Your data'), '\u2003', h('a', { href: '/privacy', class: 'link' }, 'Privacy notice')))],
  };
}
