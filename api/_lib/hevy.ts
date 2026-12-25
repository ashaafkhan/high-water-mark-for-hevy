import { randomUUID } from 'node:crypto';
import { text } from './clean.js';
import type { Config } from './config.js';
import { clearSession, readSession, sessionCookie, type Session } from './cookies.js';
import { ApiError, fail, json } from './http.js';

const TIMEOUT_MS = 8000;
const REFRESH_EARLY_MS = 60_000;
/** Longer than any request can run. */
const REMEMBER_MS = 60_000;

/** Redirects are refused so that a token or the client secret can never follow one elsewhere. */
const request = (url: string, init: RequestInit = {}) =>
  fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });

async function requestToken(config: Config, grant: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await request(`${config.hevyWeb}/api/token`, {
    method: 'POST',
    body: new URLSearchParams({ ...grant, client_id: config.clientId, client_secret: config.clientSecret }),
  });
  if (response.status === 429) throw new ApiError('rate-limited');
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (response.ok && body) return body;
  // Hevy does not document its error codes. A refusal that is not JSON came from something in front of Hevy.
  const refused = (response.status === 400 || response.status === 401) && body && body.error !== 'invalid_client';
  throw new ApiError(refused ? 'signed-out' : 'hevy-unavailable');
}

function toSession(body: Record<string, unknown>, { id, username }: Pick<Session, 'id' | 'username'>): Session {
  const { access_token: access, refresh_token: refresh, expires_in: seconds } = body;
  if (typeof access !== 'string' || typeof refresh !== 'string') throw new ApiError('hevy-unavailable');
  return { id, access, refresh, username, expiresAt: Date.now() + (typeof seconds === 'number' ? seconds : 3600) * 1000 };
}

export async function exchangeCode(config: Config, code: string): Promise<Session> {
  const body = await requestToken(config, { grant_type: 'authorization_code', code });
  return toSession(body, { id: randomUUID(), username: text(body.username).slice(0, 100) || null });
}

const later = (work: () => void) => { setTimeout(work, REMEMBER_MS).unref(); };

const refreshes = new Map<string, Promise<Session>>();

/**
 * A refresh token works once, so requests on this instance that carry the same one share its refresh,
 * including those that arrive with the old cookie just after it finished.
 */
async function refreshSession(config: Config, session: Session): Promise<Session> {
  const known = refreshes.get(session.refresh);
  if (known) {
    const next = await known;
    return refreshes.has(next.refresh) ? refreshSession(config, next) : next;
  }
  const forget = () => { refreshes.delete(session.refresh); };
  const started = requestToken(config, { grant_type: 'refresh_token', refresh_token: session.refresh })
    .then((body) => toSession(body, session));
  refreshes.set(session.refresh, started);
  started.then(() => later(forget), forget);
  return started;
}

const ended = new Set<string>();

/** Keeps requests still running on this instance from restoring a session after logout. */
export function endSession(id: string): void {
  ended.add(id);
  later(() => ended.delete(id));
}

export interface Connection { session: Session; get(path: string): Promise<unknown> }

/** Hevy answers 404 past the last page without saying how many there are, so the first page is asked for that. */
export async function getPage(
  hevy: Connection, field: 'workouts' | 'events', urlOf: (page: number) => string, page: number,
): Promise<unknown> {
  const body = await hevy.get(urlOf(page));
  if (body !== null || page === 1) return body;
  const first = await hevy.get(urlOf(1));
  return first && { ...first, [field]: [] };
}

/** The old pair is spent by now, so if the new one does not fit in a cookie the session is over. */
function saveRefreshed(session: Session, key: Buffer): string {
  try {
    return sessionCookie(session, key);
  } catch {
    throw new ApiError('signed-out');
  }
}

/**
 * Runs `work` for the signed-in visitor. A rotated token pair is always saved on the response,
 * even when a later step fails, and a session Hevy no longer accepts is cleared.
 */
export async function withSession(
  incoming: Request, config: Config | null, work: (connection: Connection) => Promise<unknown>, renewMs = REFRESH_EARLY_MS,
): Promise<Response> {
  if (!config) return fail('connect-closed');
  const saved = readSession(incoming, config.key);
  if (!saved) return fail('signed-out', [clearSession()]);
  const response = await answer(config, saved, work, renewMs);
  // Logout already cleared the cookie, and a new login may have set another since.
  return ended.has(saved.id) ? fail('signed-out') : response;
}

async function answer(
  config: Config, saved: Session, work: (connection: Connection) => Promise<unknown>, renewMs: number,
): Promise<Response> {
  const cookies: string[] = [];
  try {
    const connection: Connection = { session: saved, get };
    const renew = async () => {
      connection.session = await refreshSession(config, connection.session);
      cookies.push(saveRefreshed(connection.session, config.key));
    };
    const call = (path: string) =>
      request(config.hevyApi + path, { headers: { Authorization: `Bearer ${connection.session.access}` } });

    async function get(path: string): Promise<unknown> {
      let response = await call(path);
      if (response.status === 401 && !cookies.length) {
        await renew();
        response = await call(path);
      }
      if (response.status === 401) throw new ApiError('signed-out');
      if (response.status === 429) throw new ApiError('rate-limited');
      if (response.status === 404) return null;
      if (!response.ok) throw new ApiError('hevy-unavailable');
      return response.json();
    }

    if (saved.expiresAt - Date.now() < renewMs) await renew();
    return json(await work(connection), cookies);
  } catch (error) {
    const code = error instanceof ApiError ? error.code : 'hevy-unavailable';
    return fail(code, code === 'signed-out' ? [clearSession()] : cookies);
  }
}
