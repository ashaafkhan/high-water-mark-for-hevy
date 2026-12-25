import type { PosterKind, PosterOptions } from '../../poster';
import { NeedsConnection } from '../../poster/share';

export type { PosterKind, PosterOptions };
export { canSharePoster, NeedsConnection, posterFile, savePoster, sharePoster } from '../../poster/share';

/** The drawing code is fetched apart from the app, because it brings its own lettering. */
const load = () => import('../../poster').catch(() => { throw new NeedsConnection('The poster code could not be fetched'); });

export async function drawPoster(kind: PosterKind, options: PosterOptions): Promise<{ blob: Blob; words: string }> {
  const poster = await load();
  return { blob: await poster.exportPoster(kind, options), words: poster.describePoster(kind, options) };
}

/** Fetches what a poster needs while there is nothing else to do, so that it can be drawn offline later. */
export function preparePoster(): void {
  const start = () => { load().then(poster => poster.preloadPoster()).catch(() => undefined); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(start, { timeout: 8000 });
  else setTimeout(start, 3000);
}
