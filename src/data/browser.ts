/** Reading `indexedDB`, `locks` or `BroadcastChannel` can itself throw where a browser blocks storage. The app then does without. */
export function offered<T>(read: () => T): T | undefined {
  try {
    return read() ?? undefined;
  } catch {
    return undefined;
  }
}
