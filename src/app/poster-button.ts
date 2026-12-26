import { canSharePoster, drawPoster, NeedsConnection, posterFile, savePoster, sharePoster, type PosterKind, type PosterOptions } from './adapters/poster';
import type { Book } from './book';
import type { Context } from './context';
import { openDialog } from './dialogs';
import { button, h, icon, name, swap } from './dom';
import type { Theme } from './prefs';
import type { Lift } from '../types';

const KINDS: { kind: PosterKind; label: string; detail: string }[] = [
  { kind: 'story', label: 'Story', detail: 'PNG, 9:16' },
  { kind: 'square', label: 'Square', detail: 'PNG, 1:1' },
  { kind: 'print', label: 'Print', detail: 'SVG, A3' },
];

type Moment = NonNullable<PosterOptions['moment']>;

/** Opens the poster dialog. `lift` is null for a poster of all lifts. With `moment` the poster is first of all about that session. */
export function posterButton(ctx: Context, book: Book, lift: Lift | null, at: number | (() => number), moment?: Moment): HTMLElement {
  return button(moment ? 'Make a poster of this session' : 'Make a poster', () => openPoster(ctx, book, lift, typeof at === 'number' ? at : at(), moment), { class: 'btn', 'aria-haspopup': 'dialog' });
}

function choices<T extends string>(legend: string, group: string, options: { value: T; label: string; detail?: string }[], chosen: T, onPick: (value: T) => void): HTMLElement {
  return h('fieldset', { class: 'choices' }, h('legend', {}, legend), options.map(({ value, label, detail }) => h('label', {},
    h('input', { type: 'radio', name: group, value, checked: value === chosen, onchange: () => onPick(value) }),
    h('span', {}, label, detail && h('small', {}, detail)))));
}

function openPoster(ctx: Context, book: Book, lift: Lift | null, t: number, moment?: Moment): void {
  let kind: PosterKind = 'story';
  let theme: Theme = ctx.prefs.theme;
  let signed = false;
  let showBreaks = false;
  let about: 'session' | 'lift' = moment ? 'session' : 'lift';
  let url: string | null = null;
  let request = 0;
  let file: File | null = null;

  const picture = h('div', { class: 'poster-view' });
  const status = h('p', { class: 'soft', role: 'status' });
  // It stays in place while drawing, or the focus on it would be lost.
  const again = button('Try again', () => { if (again.getAttribute('aria-disabled') !== 'true') void draw(); }, { class: 'btn', hidden: true });
  // The file is ready before either button works: a share sheet only opens straight from a tap.
  const share = button('Share', async () => {
    if (!file) return;
    const done = await sharePoster(file);
    status.textContent = done === 'shared' ? 'Handed to the app you chose.' : done === 'saved' ? 'Sharing did not work, so the poster was downloaded.' : 'Not shared.';
  }, { class: 'btn strong', hidden: true });
  const save = button('Save', () => { if (file) savePoster(file); }, { class: 'btn strong', disabled: true });

  async function draw() {
    const id = ++request;
    file = null;
    again.setAttribute('aria-disabled', 'true');
    status.textContent = 'Drawing.';
    save.disabled = true;
    share.disabled = true;
    const options: PosterOptions = {
      lift: lift ?? undefined, moment: about === 'session' ? moment : undefined, coast: book.coast, workouts: book.workouts, t, units: ctx.prefs.units,
      summary: lift ? { typos: book.suspects(lift), unweighted: book.unweighted(lift) } : undefined,
      theme: theme === 'dark' ? 'night' : 'day', caption: signed && book.username ? book.username : undefined, showBreaks,
    };
    try {
      const { blob, words } = await drawPoster(kind, options);
      if (id !== request) return;
      file = posterFile(blob, kind, options);
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      swap(picture, h('img', { src: url, alt: words }));
      save.disabled = false;
      share.disabled = false;
      share.hidden = !canSharePoster(file);
      save.classList.toggle('strong', share.hidden);
      if (document.activeElement === again) (share.hidden ? save : share).focus();
      again.hidden = true;
      status.textContent = 'Made in this browser. Nothing was uploaded.';
    } catch (error) {
      if (id !== request) return;
      const offline = error instanceof NeedsConnection;
      status.textContent = offline ? 'The poster needs a connection the first time.' : 'The poster could not be drawn in this browser.';
      again.setAttribute('aria-disabled', 'false');
      if (!offline && document.activeElement === again) dialog.querySelector('button')?.focus();
      again.hidden = !offline;
    }
  }

  const dialog = h('dialog', { class: 'poster', 'aria-labelledby': 'poster-title' },
    h('div', { class: 'picker-head' },
      h('h2', { id: 'poster-title' }, 'Poster: ', lift ? name(lift.title) : 'all lifts'),
      button(icon('close'), () => dialog.close(), { class: 'square', 'aria-label': 'Close' })),
    h('div', { class: 'poster-body' }, picture,
      h('div', { class: 'poster-options' },
        moment && choices('Picture', 'poster-about', [{ value: 'session', label: 'This session' }, { value: 'lift', label: 'The whole lift' }], about, value => { about = value; void draw(); }),
        choices('Shape', 'poster-kind', KINDS.map(k => ({ value: k.kind, label: k.label, detail: k.detail })), kind, value => { kind = value; void draw(); }),
        choices<Theme>('Chart', 'poster-theme', [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Night' }], theme, value => { theme = value; void draw(); }),
        book.breaks.some(b => !b.ongoing) && h('label', { class: 'tick' },
          h('input', { type: 'checkbox', onchange: (event: Event) => { showBreaks = (event.target as HTMLInputElement).checked; void draw(); } }),
          h('span', {}, 'Show breaks in training')),
        !book.sample && book.username && h('label', { class: 'tick' },
          h('input', { type: 'checkbox', onchange: (event: Event) => { signed = (event.target as HTMLInputElement).checked; void draw(); } }),
          h('span', {}, 'Add my Hevy username')),
        h('div', { class: 'row' }, share, save, again), status)));
  openDialog(dialog, () => {
    request++;
    if (url) URL.revokeObjectURL(url);
  });
  void draw();
}
