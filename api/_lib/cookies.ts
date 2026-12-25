import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

/** `id` stays the same across refreshes. */
export interface Session { id: string; access: string; refresh: string; expiresAt: number; username: string | null }

const SESSION = '__Host-tidemark';
const STATE = '__Host-tidemark-state';
const SESSION_SECONDS = 60 * 24 * 3600;
const STATE_SECONDS = 600;
const MAX_VALUE = 3500;

const derive = (key: Buffer, use: string) => Buffer.from(hkdfSync('sha256', key, '', `tidemark ${use}`, 32));

function setCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function readCookie(request: Request, name: string): string | null {
  const pairs = (request.headers.get('cookie') ?? '').split(';').map((pair) => pair.trim());
  return pairs.find((pair) => pair.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
}

export function sessionCookie(session: Session, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive(key, 'session'), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(session), 'utf8'), cipher.final()]);
  const value = Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
  if (value.length > MAX_VALUE) throw new Error('Session is too large for a cookie');
  return setCookie(SESSION, value, SESSION_SECONDS);
}

export function readSession(request: Request, key: Buffer): Session | null {
  const sealed = Buffer.from(readCookie(request, SESSION) ?? '', 'base64url');
  if (sealed.length <= 28) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', derive(key, 'session'), sealed.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(sealed.subarray(12, 28));
    return JSON.parse(decipher.update(sealed.subarray(28), undefined, 'utf8') + decipher.final('utf8')) as Session;
  } catch {
    return null;
  }
}

export const clearSession = () => setCookie(SESSION, '', 0);

const sign = (text: string, key: Buffer) => createHmac('sha256', derive(key, 'state')).update(text).digest('base64url');

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createState(key: Buffer, now = Date.now()): { state: string; cookie: string } {
  const state = randomBytes(32).toString('base64url');
  const body = `${state}.${now + STATE_SECONDS * 1000}`;
  return { state, cookie: setCookie(STATE, `${body}.${sign(body, key)}`, STATE_SECONDS) };
}

export function stateMatches(request: Request, returned: string | null, key: Buffer, now = Date.now()): boolean {
  const [state = '', expires = '', signature = ''] = (readCookie(request, STATE) ?? '').split('.');
  const genuine = same(signature, sign(`${state}.${expires}`, key));
  return genuine && Number(expires) > now && same(returned ?? '', state);
}

export const clearState = () => setCookie(STATE, '', 0);
