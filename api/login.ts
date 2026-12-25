import { readConfig } from './_lib/config.js';
import { createState } from './_lib/cookies.js';
import { redirect } from './_lib/http.js';

export function GET(): Response {
  const config = readConfig();
  if (!config) return redirect('/?connect=closed');
  const { state, cookie } = createState(config.key);
  const query = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.redirectUri, state });
  return redirect(`${config.hevyWeb}/oauth/authorize?${query}`, [cookie]);
}
