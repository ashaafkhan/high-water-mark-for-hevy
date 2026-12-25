// Handing over a finished poster. Kept apart from the drawing code, so the app can import it without the lettering.
import { dayOf, weightText } from './facts';
import type { PosterKind, PosterOptions } from './index';

/** The parts a poster needs could not be fetched. Trying again with a connection can work. */
export class NeedsConnection extends Error { override name = 'NeedsConnection'; }

const slug = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}.]+/gu, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60);
const isoDay = (t: number) => new Date(dayOf(t) * 86_400_000).toISOString().slice(0, 10);

/** The poster as a named file: "lat-pulldown-cable-2026-12-24-story.png". A caption never goes into the name. */
export function posterFile(blob: Blob, kind: PosterKind, { lift, moment, t, units }: Pick<PosterOptions, 'lift' | 'moment' | 't' | 'units'>): File {
  const session = moment && lift?.marks.find(m => m.workoutId === moment.workoutId);
  const set = session && moment.set ? `-${weightText(moment.set.kg, units)}-${units}-x-${moment.set.reps}` : '';
  const name = lift ? `${slug(lift.title) || 'lift'}${set}` : 'all-lifts';
  return new File([blob], `${name}-${isoDay(session?.t ?? t)}-${kind}.${blob.type.includes('svg') ? 'svg' : 'png'}`, { type: blob.type });
}

/** Whether this device has a share sheet that takes this file. */
export function canSharePoster(file: File): boolean {
  try {
    return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true;
  } catch { return false; }
}

/** Downloads the file. */
export function savePoster(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Opens the device's share sheet, or downloads the file where there is none or it fails. Call it straight from the tap,
 * with a file that is already drawn. Only the file is passed on: the site's address is on the poster, and some apps
 * drop the picture when a link comes with it.
 */
export async function sharePoster(file: File): Promise<'shared' | 'cancelled' | 'saved'> {
  if (canSharePoster(file)) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (error) {
      // AbortError: the person closed the sheet. InvalidStateError: a sheet is already open.
      if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'InvalidStateError')) return 'cancelled';
    }
  }
  savePoster(file);
  return 'saved';
}
