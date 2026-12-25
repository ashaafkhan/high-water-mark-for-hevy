import { offered } from '../../data/browser';

export { data, DataError, type SavedHistory } from '../../data';

/** The data layer tells every open tab about a disconnect. This tab hears its own message too. */
export function onDisconnect(act: () => void): void {
  offered(() => new BroadcastChannel('tidemark'))?.addEventListener('message', ({ data: message }) => {
    if (message === 'disconnected') act();
  });
}
