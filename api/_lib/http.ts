export type ErrorCode =
  | 'signed-out' | 'connect-closed' | 'rate-limited' | 'hevy-unavailable' | 'bad-request' | 'cross-site';

const STATUS: Record<ErrorCode, number> = {
  'signed-out': 401, 'connect-closed': 503, 'rate-limited': 429, 'hevy-unavailable': 502, 'bad-request': 400, 'cross-site': 403,
};

export class ApiError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

function headers(cookies: string[], extra: Record<string, string> = {}): Headers {
  const result = new Headers({ 'Cache-Control': 'no-store', ...extra });
  for (const cookie of cookies) result.append('Set-Cookie', cookie);
  return result;
}

export function json(body: unknown, cookies: string[] = [], status = 200): Response {
  return Response.json(body, { status, headers: headers(cookies) });
}

export function fail(code: ErrorCode, cookies: string[] = []): Response {
  return json({ error: code }, cookies, STATUS[code]);
}

export function redirect(location: string, cookies: string[] = []): Response {
  return new Response(null, { status: 302, headers: headers(cookies, { Location: location }) });
}

/** Browsers always send Origin with a POST, so a missing one is refused too. */
export function isSameSite(request: Request, appOrigin: string | null): boolean {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if (!origin || (site && site !== 'same-origin')) return false;
  return origin === new URL(request.url).origin || origin === appOrigin;
}

export function pageParam(url: URL): number {
  const page = url.searchParams.get('page') ?? '1';
  if (!/^[1-9]\d{0,5}$/.test(page)) throw new ApiError('bad-request');
  return Number(page);
}

export function sinceParam(url: URL): string {
  const since = new Date(url.searchParams.get('since') ?? '');
  if (Number.isNaN(since.getTime())) throw new ApiError('bad-request');
  return since.toISOString();
}
