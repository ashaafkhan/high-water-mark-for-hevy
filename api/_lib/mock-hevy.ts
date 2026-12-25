import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const MOCK_CLIENT = { id: 'mock-client', secret: 'mock-secret' };

interface MockOptions { workouts?: object[]; events?: object[] }

/** A local stand-in for hevy.com and api.hevyapp.com. Flip the public fields to act out failures. */
export class MockHevy {
  url = '';
  /** The next visitor declines on the consent screen. */
  deny = false;
  rateLimited = false;
  down = false;
  /** The API refuses every access token, even new ones. */
  refuseAccess = false;
  tokenSeconds = 3600;
  refreshes = 0;
  readonly paths: string[] = [];

  private readonly workouts: object[];
  private readonly events: object[];
  private readonly codes = new Set<string>();
  private readonly access = new Map<string, number>();
  private readonly refresh = new Set<string>();
  private readonly server = createServer((req, res) => void this.handle(req, res));

  constructor({ workouts = [], events = [] }: MockOptions = {}) {
    this.workouts = workouts;
    this.events = events;
  }

  async start(port = 0): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** Access tokens stop working early; refresh tokens still work. */
  expireAccess(): void {
    this.access.clear();
  }

  /** The user removed the app in Hevy. */
  revoke(): void {
    this.access.clear();
    this.refresh.clear();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.url);
    this.paths.push(url.pathname + url.search);
    if (this.down) return send(res, 500);
    if (url.pathname === '/oauth/authorize') return this.authorize(url, res);
    if (url.pathname === '/api/token' && req.method === 'POST') return this.token(await readForm(req), res);

    if (this.rateLimited) return send(res, 429);
    const token = req.headers.authorization?.replace('Bearer ', '') ?? '';
    if (this.refuseAccess || (this.access.get(token) ?? 0) <= Date.now()) return send(res, 401, { error: 'Unauthorized' });
    if (url.pathname === '/v1/workouts') return sendPage(url, res, 'workouts', this.workouts);
    if (url.pathname === '/v1/workouts/events') return sendPage(url, res, 'events', this.events);
    if (url.pathname === '/v1/workouts/count') return send(res, 200, { workout_count: this.workouts.length });
    send(res, 404);
  }

  private authorize(url: URL, res: ServerResponse): void {
    const back = new URL(url.searchParams.get('redirect_uri') ?? '');
    if (this.deny) {
      back.searchParams.set('error', 'access_denied');
    } else {
      const code = randomUUID();
      this.codes.add(code);
      back.searchParams.set('code', code);
    }
    back.searchParams.set('state', url.searchParams.get('state') ?? '');
    res.writeHead(302, { Location: back.href }).end();
  }

  private token(form: URLSearchParams, res: ServerResponse): void {
    if (form.get('client_id') !== MOCK_CLIENT.id || form.get('client_secret') !== MOCK_CLIENT.secret) {
      return send(res, 401, { error: 'invalid_client' });
    }
    const first = form.get('grant_type') === 'authorization_code';
    if (!first) this.refreshes++;
    const known = first ? this.codes.delete(form.get('code') ?? '') : this.refresh.delete(form.get('refresh_token') ?? '');
    if (!known) return send(res, 400, { error: 'invalid_grant' });

    const pair = { access_token: `access-${randomUUID()}`, refresh_token: `refresh-${randomUUID()}` };
    this.access.set(pair.access_token, Date.now() + this.tokenSeconds * 1000);
    this.refresh.add(pair.refresh_token);
    const user = first ? { user_id: randomUUID(), username: 'mock_lifter', profile_pic: null } : {};
    send(res, 200, { ...pair, token_type: 'Bearer', expires_in: this.tokenSeconds, ...user });
  }
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

function sendPage(url: URL, res: ServerResponse, field: string, items: object[]): void {
  const page = Number(url.searchParams.get('page') ?? 1);
  const size = Number(url.searchParams.get('pageSize') ?? 5);
  if (size > 10) return send(res, 400, { error: 'Invalid page size' });
  const pageCount = Math.ceil(items.length / size);
  if (page > 1 && page > pageCount) return send(res, 404, { error: 'Page not found' });
  send(res, 200, { page, page_count: pageCount, [field]: items.slice((page - 1) * size, page * size) });
}

function send(res: ServerResponse, status: number, body?: object): void {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(body && JSON.stringify(body));
}
