// Every dialog adds one step to the browser's history, so Back closes it and leaves the page where it was.

let open: HTMLDialogElement | null = null;
/** Set while this file itself is stepping back over the entry of a closed dialog. */
let returning = false;

const isDialogEntry = () => (history.state as { dialog?: true } | null)?.dialog === true;

function addEntry() {
  history.replaceState({ y: window.scrollY }, '');
  history.pushState({ y: window.scrollY, dialog: true }, '');
}

/** A native dialog, so focus is trapped, Escape closes it and focus returns to the button that opened it. */
export function openDialog(dialog: HTMLDialogElement, onClose: () => void = () => {}): void {
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    onClose();
    dialog.remove();
    if (open !== dialog) return;
    open = null;
    if (!isDialogEntry() || returning) return;
    returning = true;
    history.back();
  });
  open = dialog;
  document.body.append(dialog);
  dialog.showModal();
  if (!returning) addEntry();
}

export const isDialogOpen = () => open !== null;

/** Called first on every step through the history. True when the step only opened or closed a dialog. */
export function handleStep(): boolean {
  if (returning) {
    returning = false;
    // Another dialog was opened before the browser had finished stepping back.
    if (open) addEntry();
    return true;
  }
  if (!open) {
    if (isDialogEntry()) history.replaceState({ y: window.scrollY }, '');
    return false;
  }
  open.close();
  return true;
}

/** Closes the dialog because the page behind it changes. True when the new address should take the place of its entry. */
export function leaveDialog(): boolean {
  const dialog = open;
  open = null;
  dialog?.close();
  return isDialogEntry() && !returning;
}
