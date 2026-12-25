import { appOrigin, readConfig } from './_lib/config.js';
import { clearSession, clearState, readSession } from './_lib/cookies.js';
import { endSession } from './_lib/hevy.js';
import { fail, isSameSite, json } from './_lib/http.js';

export function POST(request: Request): Response {
  if (!isSameSite(request, appOrigin())) return fail('cross-site');
  const config = readConfig();
  const session = config && readSession(request, config.key);
  if (session) endSession(session.id);
  return json({ ok: true }, [clearSession(), clearState()]);
}
