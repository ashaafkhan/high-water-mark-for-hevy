import type { Book } from './book';
import { openDialog } from './dialogs';
import { button, h, icon, name, swap } from './dom';
import { date, plural } from './format';
import { hrefOf } from './router';
import type { Lift } from '../types';

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Every word typed has to appear somewhere in the name, in any order. */
export function matches(title: string, query: string): boolean {
  const text = plain(title);
  return plain(query).split(/\s+/).every(word => text.includes(word));
}

export function openPicker(book: Book, current: Lift | null): void {
  const found = h('p', { class: 'picker-count', role: 'status' });
  const rows = h('ul', { class: 'picker-list' });
  const field = h('input', { type: 'search', id: 'lift-search', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go' });

  function show() {
    const lifts = book.coast.lifts.filter(l => matches(l.title, field.value));
    found.textContent = lifts.length === 0 ? 'No lift with that name.' : plural(lifts.length, 'lift');
    swap(rows, lifts.map(lift => h('li', {},
      h('a', { href: hrefOf({ page: 'lift', sample: book.sample, id: book.addressOf(lift.key) }), 'aria-current': lift.key === current?.key && 'page' },
        h('span', { class: 'picker-name' }, name(lift.title)),
        h('span', { class: 'picker-fact' }, `${plural(lift.days, 'training day')}, last on ${date(lift.lastT)}`)))));
  }
  field.addEventListener('input', show);
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') rows.querySelector('a')?.click();
  });

  const dialog = h('dialog', { class: 'picker', 'aria-labelledby': 'picker-title' },
    h('div', { class: 'picker-head' },
      h('h2', { id: 'picker-title' }, 'Choose a lift'),
      button(icon('close'), () => dialog.close(), { class: 'square', 'aria-label': 'Close' })),
    h('label', { for: 'lift-search' }, 'Search by name'),
    field, found, rows);
  show();
  openDialog(dialog);
  field.focus();
}
