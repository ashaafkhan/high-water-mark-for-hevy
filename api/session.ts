import type { Session } from '../src/types.js';
import { connectionsClosed, readConfig } from './_lib/config.js';
import { clearSession } from './_lib/cookies.js';
import { withSession } from './_lib/hevy.js';
import { json } from './_lib/http.js';

/**
 * Renews well before the data calls would, so that a page loading in parallel right after this
 * does not renew the same single-use token on two servers at once.
 */
const RENEW_MS = 5 * 60_000;

export async function GET(request: Request): Promise<Response> {
  const config = readConfig();
  const response = await withSession(request, config, async ({ session }): Promise<Session> =>
    ({ mode: 'connected', username: session.username }), RENEW_MS);
  if (response.status !== 401 && response.status !== 503) return response;
  const signedOut: Session = { mode: 'signed-out', connectOpen: config !== null };
  return json(signedOut, connectionsClosed() ? [clearSession()] : response.headers.getSetCookie());
}
