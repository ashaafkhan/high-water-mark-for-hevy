import { readConfig } from './_lib/config.js';
import { createState } from './_lib/cookies.js';
import { redirect } from './_lib/http.js';

/** Only this site's own button, or an address somebody typed, may start a connection. Another website may not. */
const startedElsewhere = (request: Request): boolean =>
  !['same-origin', 'none'].includes(request.headers.get('sec-fetch-site') ?? 'none');

export function GET(request: Request): Response {
  if (startedElsewhere(request)) return redirect('/');
  const config = readConfig();
  if (!config) return redirect('/?connect=closed');
  const { state, cookie } = createState(config.key);
  const query = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri, state });
  return redirect(`${config.hevyWeb}/oauth/authorize?${query}`, [cookie]);
}
