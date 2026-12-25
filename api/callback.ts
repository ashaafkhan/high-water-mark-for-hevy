import { readConfig } from './_lib/config.js';
import { clearState, sessionCookie, stateMatches } from './_lib/cookies.js';
import { exchangeCode } from './_lib/hevy.js';
import { redirect } from './_lib/http.js';

export async function GET(request: Request): Promise<Response> {
  const config = readConfig();
  if (!config) return redirect('/?connect=closed');
  const params = new URL(request.url).searchParams;
  const genuine = stateMatches(request, params.get('state'), config.key);
  /** A link without the right state must not end a login in progress. */
  const leave = (query: string, cookies: string[] = []) =>
    redirect(`${config.appUrl}/${query}`, genuine ? [clearState(), ...cookies] : []);

  if (params.get('error') === 'access_denied') return leave('?connect=denied');
  const code = params.get('code');
  if (!code || !genuine) return leave('?connect=failed');
  try {
    return leave('', [sessionCookie(await exchangeCode(config, code), config.key)]);
  } catch {
    return leave('?connect=failed');
  }
}
