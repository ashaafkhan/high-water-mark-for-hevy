import { legalGaps } from '../../src/app/legal.js';

export interface Config {
  clientId: string; clientSecret: string; key: Buffer;
  appUrl: string; redirectUri: string;
  hevyWeb: string; hevyApi: string;
}

type Env = Record<string, string | undefined>;

/** Null when anything needed to connect is missing or malformed: the site then runs in sample mode. */
export function readConfig(env: Env = process.env): Config | null {
  if (connectionsClosed(env) || !readyForAccounts(env)) return null;
  const { HEVY_CLIENT_ID: clientId, HEVY_CLIENT_SECRET: clientSecret } = env;
  const key = Buffer.from(env.SESSION_KEY ?? '', 'base64');
  const appUrl = appOrigin(env);
  if (!clientId || !clientSecret || key.length !== 32 || !appUrl) return null;

  const overrides = onOwnMachine(env) ? env : {};
  return {
    clientId, clientSecret, key, appUrl,
    redirectUri: `${appUrl}/api/callback`,
    hevyWeb: overrides.HEVY_WEB_URL || 'https://hevy.com',
    hevyApi: overrides.HEVY_API_URL || 'https://api.hevyapp.com',
  };
}

/** Judged by the address, because a host can be set up not to pass VERCEL_ENV on. */
const onOwnMachine = (env: Env): boolean => {
  const origin = appOrigin(env);
  return origin !== null && new URL(origin).hostname === 'localhost' && env.VERCEL_ENV !== 'production' && env.VERCEL_ENV !== 'preview';
};

/** On a deployed site nobody can connect while the privacy notice still has gaps. A developer's machine and the tests may. */
const readyForAccounts = (env: Env): boolean => onOwnMachine(env) || legalGaps().length === 0;

/** The shutdown switch: ends every session at its next visit. */
export const connectionsClosed = (env: Env = process.env): boolean => env.CONNECTIONS_CLOSED === '1';

export function appOrigin(env: Env = process.env): string | null {
  if (!env.APP_URL || !URL.canParse(env.APP_URL)) return null;
  const url = new URL(env.APP_URL);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost');
  return secure ? url.origin : null;
}
