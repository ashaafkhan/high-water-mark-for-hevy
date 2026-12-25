// The only way this app puts text on the page. Children are always text nodes, so titles from Hevy cannot become markup.

export type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown>;

function fill(el: Element, children: Child[]): void {
  for (const child of children) {
    if (Array.isArray(child)) fill(el, child);
    else if (child !== null && child !== undefined && child !== false) el.append(child instanceof Node ? child : String(child));
  }
}

function assign(el: Element, props: Props): void {
  for (const [name, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === 'function') el.addEventListener(name.slice(2), value as EventListener);
    else el.setAttribute(name, value === true ? '' : String(value));
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  assign(el, props);
  fill(el, children);
  return el;
}

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  assign(el, props);
  fill(el, children);
  return el;
}

export function swap(el: Element, ...children: Child[]): void {
  el.replaceChildren();
  fill(el, children);
}

/** Lift and session names can be in any script, so they are isolated from the direction of the text around them. */
export const name = (text: string) => h('bdi', {}, text.trim() || 'Untitled');

export const button = (label: Child, onclick: (event: MouseEvent) => void, props: Props = {}) =>
  h('button', { type: 'button', onclick, ...props }, label);

const ICONS = {
  play: 'M4 2l10 6-10 6z',
  pause: 'M3 2h4v12H3zM9 2h4v12H9z',
  less: 'M2 7h12v2H2z',
  more: 'M7 2h2v5h5v2H9v5H7V9H2V7h5z',
  close: 'M3.4 2L8 6.6 12.6 2 14 3.4 9.4 8l4.6 4.6-1.4 1.4L8 9.4 3.4 14 2 12.6 6.6 8 2 3.4z',
  night: 'M8 1a7 7 0 100 14A7 7 0 008 1zm0 1.6v10.8A5.4 5.4 0 018 2.6z',
};
export type IconName = keyof typeof ICONS;
export const icon = (id: IconName) =>
  svg('svg', { viewBox: '0 0 16 16', class: 'icon', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: ICONS[id] }));
