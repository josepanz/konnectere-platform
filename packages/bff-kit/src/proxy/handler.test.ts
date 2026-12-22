import { generateKeyPairSync } from 'node:crypto';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createActorVerifier, type VerifiedActor } from '../m2m/actor-verifier.js';
import { MemoryReplayCache } from '../m2m/replay-cache.js';
import type { AuditEventDraft, AuditEventSink } from '../audit/audit-events.js';
import type { StoredSession } from '../types.js';
import { ActorAssertionSigner } from './actor-assertion.js';
import { createProxyHandler, type ProxyHandlerOptions } from './handler.js';
import { compileRoutes, parseRoutes } from './routes.js';
import { createUpstreamAuth, type ProxyAuthOptions } from './upstream-auth.js';

const UUID = '3b241101-e2bb-4255-8caf-4136c566a962';
const ROUTES = `
routes:
  - { method: GET, path: /orders, upstreamPath: /api/orders, permission: orders:orders.read, query: [page] }
  - { method: GET, path: /orders/:id, upstreamPath: /api/orders/:id, params: { id: uuid }, permission: orders:orders.read }
  - { method: POST, path: /orders, upstreamPath: /api/orders, permission: orders:orders.write, bodyAllowlist: [customer, total], auditFields: [customer], maxBodyBytes: 200 }
  - { method: PUT, path: /orders/:id, upstreamPath: /api/orders/:id, params: { id: uuid }, permission: orders:orders.write, bodyAllowlist: [status, note], bodyMode: strip, scope: "orders:write" }
  - { method: DELETE, path: /orders/:id, upstreamPath: /api/orders/:id, params: { id: uuid }, permission: [orders:orders.write, orders:orders.admin], permissionMode: all }
  - { method: GET, path: /boom, upstreamPath: /api/boom, authenticatedOnly: true }
  - { method: GET, path: /flaky, upstreamPath: /api/flaky, authenticatedOnly: true }
  - { method: GET, path: /redirect, upstreamPath: /api/redirect, authenticatedOnly: true }
  - { method: GET, path: /invalid, upstreamPath: /api/invalid, authenticatedOnly: true }
  - { method: GET, path: /forbidden, upstreamPath: /api/forbidden, authenticatedOnly: true }
  - { method: GET, path: /unauth, upstreamPath: /api/unauth, authenticatedOnly: true }
  - { method: GET, path: /download, upstreamPath: /api/download, authenticatedOnly: true }
  - { method: GET, path: /slow, upstreamPath: /api/slow, authenticatedOnly: true, timeoutMs: 100 }
`;

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

const servers: Server[] = [];
async function listen(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

const session = (over: Partial<StoredSession> = {}): StoredSession => ({
  sid: 's1',
  userId: 'u1',
  provider: 'keycloak',
  authMethod: 'oidc',
  username: 'ana',
  email: 'ana@acme.test',
  roles: ['ops'],
  permissions: ['orders:orders.read', 'orders:orders.write'],
  expiresAt: Date.now() + 3_600_000,
  tokens: { accessToken: 'idp-token-1', accessTokenExpiresAt: Date.now() + 3_600_000 },
  createdAt: Date.now(),
  ...over,
});

const read = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let data = '';
    req.on('data', (c: Buffer) => (data += c.toString()));
    req.on('end', () => resolve(data));
  });

let seen: Seen[];
let upstream: string;
let sessions: Record<string, StoredSession>;
let events: AuditEventDraft[];
let flakyCalls: number;

const sink: AuditEventSink = { emit: (e) => void events.push(e) };

beforeEach(async () => {
  seen = [];
  events = [];
  flakyCalls = 0;
  sessions = { s1: session(), reader: session({ permissions: ['orders:orders.read'] }) };
  upstream = await listen(async (req, res) => {
    const body = await read(req);
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
    const path = (req.url ?? '').split('?')[0];
    const json = (status: number, data: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'core=1',
        'X-Powered-By': 'secret-framework',
        Server: 'core/9.9',
        ...headers,
      });
      res.end(JSON.stringify(data));
    };
    if (path === '/api/boom')
      return json(500, { stack: 'at /srv/core/internal.js:10', sql: 'select * from secrets' });
    if (path === '/api/flaky')
      return flakyCalls++ === 0 ? json(503, { retry: true }) : json(200, { ok: true });
    if (path === '/api/redirect')
      return json(302, {}, { Location: 'https://evil.example.test/steal' });
    if (path === '/api/invalid')
      return json(
        422,
        { detail: 'total debe ser positivo', trace: 'internal-1' },
        { 'Content-Type': 'application/problem+json' },
      );
    if (path === '/api/forbidden') return json(403, { detail: 'interno' });
    if (path === '/api/unauth') return json(401, { detail: 'credenciales del proxy inválidas' });
    if (path === '/api/slow') return void setTimeout(() => json(200, {}), 500);
    if (path === '/api/download') {
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="a.pdf"',
      });
      return void res.end(Buffer.from('%PDF-1.7 contenido'));
    }
    return json(200, { ok: true, path });
  });
});

interface Harness {
  call(
    path: string,
    init?: {
      method?: string;
      body?: string;
      sid?: string;
      headers?: Record<string, string>;
      csrf?: boolean;
      contentType?: string;
    },
  ): Promise<{
    status: number;
    headers: Headers;
    text: string;
    json: () => Record<string, unknown>;
  }>;
}

async function proxy(
  auth: ProxyAuthOptions = { mode: 'none' },
  extra: Partial<ProxyHandlerOptions> = {},
): Promise<Harness> {
  const handler = createProxyHandler({
    upstream,
    routes: compileRoutes(parseRoutes(ROUTES)),
    auth: createUpstreamAuth(auth),
    store: { get: (sid) => Promise.resolve(sessions[sid] ?? null) },
    audit: sink,
    module: 'orders',
    clientId: 'acme-proxy',
    ...extra,
  });
  const base = await listen((req, res) => void handler(req, res));
  return {
    async call(path, init = {}) {
      const sid = init.sid ?? 's1';
      // Como un navegador en el mismo origen (sin esto, una mutación con sesión es 403 por origen).
      const headers: Record<string, string> = { 'sec-fetch-site': 'same-origin', ...init.headers };
      if (sid !== 'none') headers.cookie = `knx_sid=${sid}; knx_csrf=tok; other=1`;
      if (init.csrf !== false) headers['x-csrf-token'] = 'tok';
      if (init.body !== undefined) headers['content-type'] = init.contentType ?? 'application/json';
      const res = await fetch(`${base}${path}`, {
        method: init.method ?? 'GET',
        headers,
        ...(init.body === undefined ? {} : { body: init.body }),
        redirect: 'manual',
      });
      const text = await res.text();
      return {
        status: res.status,
        headers: res.headers,
        text,
        json: () => JSON.parse(text) as Record<string, unknown>,
      };
    },
  };
}
const codes = () => events.map((e) => e.code);

describe('allowlist, sesión, CSRF y permisos', () => {
  it('sin sesión -> 401 problem+json; sesión inválida -> 401', async () => {
    const p = await proxy();
    const anon = await p.call('/orders', { sid: 'none' });
    expect(anon.status).toBe(401);
    expect(anon.headers.get('content-type')).toBe('application/problem+json');
    expect(anon.json()).toMatchObject({ title: 'No autenticado', status: 401 });
    expect((await p.call('/orders', { sid: 'zzz' })).status).toBe(401);
    expect(seen).toHaveLength(0);
    expect(codes()).toEqual(['PROXY_REQUEST_DENIED', 'PROXY_REQUEST_DENIED']);
  });

  it('ruta no declarada -> 404; método no declarado -> 405 con Allow; nunca llega al upstream', async () => {
    const p = await proxy();
    expect((await p.call('/admin/users')).status).toBe(404);
    const method = await p.call(`/orders/${UUID}`, { method: 'PATCH', body: '{}' });
    expect(method.status).toBe(405);
    expect(method.headers.get('allow')).toBe('GET, PUT, DELETE');
    expect(seen).toHaveLength(0);
    expect(events[0]).toMatchObject({
      code: 'PROXY_REQUEST_DENIED',
      outcome: 'denied',
      actor: 'user:u1',
      module: 'orders',
    });
  });

  it('CSRF obligatorio en mutaciones (no en GET)', async () => {
    const p = await proxy();
    expect((await p.call('/orders', { csrf: false })).status).toBe(200);
    const denied = await p.call('/orders', {
      method: 'POST',
      body: '{"customer":"a","total":1}',
      csrf: false,
    });
    expect(denied.status).toBe(403);
    expect(events.at(-1)?.detail).toMatchObject({ reason: 'csrf' });
    expect(
      (
        await p.call('/orders', {
          method: 'POST',
          body: '{"customer":"a","total":1}',
          headers: { 'x-csrf-token': 'otro' },
          csrf: false,
        })
      ).status,
    ).toBe(403);
  });

  it('mutaciones: Origin/Sec-Fetch-Site de otro sitio o ausentes con sesión -> 403 auditado', async () => {
    const p = await proxy(
      { mode: 'none' },
      { origins: { allowedOrigins: ['https://app.acme.test'], allowSameSite: false } },
    );
    const post = (headers: Record<string, string>) =>
      p.call('/orders', { method: 'POST', body: '{"customer":"a","total":1}', headers });
    expect((await post({ origin: 'https://app.acme.test' })).status).toBe(200);
    const evil = await post({ origin: 'https://evil.example.test' });
    expect(evil.status).toBe(403);
    expect(evil.headers.get('content-type')).toBe('application/problem+json');
    expect(events.at(-1)).toMatchObject({
      code: 'PROXY_REQUEST_DENIED',
      detail: { reason: 'origin:origin-not-allowed' },
    });
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': '' })).status).toBe(403);
    expect(events.at(-1)?.detail).toMatchObject({ reason: 'origin:no-origin-with-session' });
    // GET no se valida (no muta).
    expect(
      (await p.call('/orders', { headers: { origin: 'https://evil.example.test' } })).status,
    ).toBe(200);
    expect(seen.filter((s) => s.method === 'POST')).toHaveLength(1);
  });

  it('COOKIE_PREFIX: lee <prefix>_sid y <prefix>_csrf', async () => {
    const p = await proxy(
      { mode: 'none' },
      { cookieName: 'acme_sid', csrfCookieName: 'acme_csrf' },
    );
    const post = (cookie: string) =>
      p.call('/orders', {
        method: 'POST',
        body: '{"customer":"a","total":1}',
        sid: 'none',
        headers: { cookie },
      });
    expect((await post('acme_sid=s1; acme_csrf=tok')).status).toBe(200);
    expect((await post('acme_sid=s1; knx_csrf=tok')).status).toBe(403);
    expect((await post('knx_sid=s1; acme_csrf=tok')).status).toBe(401);
  });

  it('permiso por ruta (BFLA): 403 auditado con lo requerido; permissionMode all', async () => {
    const p = await proxy();
    const denied = await p.call('/orders', {
      method: 'POST',
      body: '{"customer":"a","total":1}',
      sid: 'reader',
    });
    expect(denied.status).toBe(403);
    expect(denied.json()).not.toHaveProperty('detail');
    expect(events.at(-1)).toMatchObject({
      code: 'PROXY_REQUEST_DENIED',
      detail: { reason: 'authz', required: 'orders:orders.write' },
    });
    expect((await p.call(`/orders/${UUID}`, { method: 'DELETE' })).status).toBe(403);
    sessions.s1 = session({ permissions: ['platform:admin'] });
    expect((await p.call(`/orders/${UUID}`, { method: 'DELETE' })).status).toBe(200);
  });

  it('IDOR: parámetro inválido y traversal se rechazan sin llegar al upstream', async () => {
    const p = await proxy();
    expect((await p.call('/orders/1')).status).toBe(400);
    expect((await p.call('/orders/..%2fadmin')).status).toBe(400);
    // fetch normaliza %2e%2e en el cliente (llega como /admin: no declarada); el caso crudo está en routes.test.
    expect((await p.call('/orders/%2e%2e/admin')).status).toBe(404);
    expect(seen).toHaveLength(0);
  });
});

describe('reenvío seguro', () => {
  it('filtra headers: las cookies del BFF y headers falsos de actor nunca viajan', async () => {
    const p = await proxy();
    await p.call('/orders?page=2&admin=true', {
      headers: {
        authorization: 'Bearer robado',
        'x-actor-email': 'admin@acme.test',
        'x-forwarded-host': 'evil',
        host: 'evil.test',
        accept: 'application/json',
        'x-request-id': 'req-12345678',
      },
    });
    const [call] = seen;
    expect(call?.url).toBe('/api/orders?page=2');
    expect(call?.headers.cookie).toBeUndefined();
    expect(call?.headers.authorization).toBeUndefined();
    expect(call?.headers['x-actor-email']).toBeUndefined();
    expect(call?.headers['x-forwarded-host']).toBeUndefined();
    expect(call?.headers.host).toBe(new URL(upstream).host);
    expect(call?.headers.accept).toBe('application/json');
    expect(call?.headers['x-request-id']).toBe('req-12345678');
    expect(call?.headers.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  });

  it('respuesta: sin set-cookie ni server, con cabeceras de seguridad y X-Request-Id', async () => {
    const p = await proxy();
    const res = await p.call('/orders');
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('BOPLA: bodyAllowlist rechaza campos no declarados (reject) o los descarta (strip)', async () => {
    const p = await proxy();
    const rejected = await p.call('/orders', {
      method: 'POST',
      body: '{"customer":"a","total":1,"role":"admin"}',
    });
    expect(rejected.status).toBe(400);
    expect(rejected.json().detail).toBe('El cuerpo incluye campos no permitidos');
    expect(seen).toHaveLength(0);
    const stripped = await p.call(`/orders/${UUID}`, {
      method: 'PUT',
      body: '{"status":"paid","isAdmin":true}',
    });
    expect(stripped.status).toBe(200);
    expect(JSON.parse(seen[0]?.body ?? '{}')).toEqual({ status: 'paid' });
    expect(
      (await p.call('/orders', { method: 'POST', body: 'a=1', contentType: 'text/plain' })).status,
    ).toBe(415);
    expect((await p.call('/orders', { method: 'POST', body: '{no json' })).status).toBe(400);
    expect((await p.call('/orders', { method: 'POST', body: '[1]' })).status).toBe(400);
  });

  it('bodyPassthrough: reenvía el cuerpo sin filtrar y queda en PROXY_MUTATION', async () => {
    const p = await proxy(
      { mode: 'none' },
      {
        routes: compileRoutes([
          {
            method: 'POST',
            path: '/orders',
            upstreamPath: '/api/orders',
            permission: 'orders:orders.write',
            bodyPassthrough: true,
          },
        ]),
      },
    );
    expect((await p.call('/orders', { method: 'POST', body: '{"libre":1}' })).status).toBe(200);
    expect(seen[0]?.body).toBe('{"libre":1}');
    expect(events.at(-1)).toMatchObject({
      code: 'PROXY_MUTATION',
      detail: { bodyPassthrough: true },
    });
  });

  it('límite de tamaño del cuerpo -> 413', async () => {
    const p = await proxy();
    const big = JSON.stringify({ customer: 'x'.repeat(500), total: 1 });
    expect((await p.call('/orders', { method: 'POST', body: big })).status).toBe(413);
    expect(seen).toHaveLength(0);
  });

  it('mutación exitosa: PROXY_MUTATION con ruta plantilla, status, actor y solo los campos auditables', async () => {
    const p = await proxy();
    const res = await p.call('/orders', { method: 'POST', body: '{"customer":"acme","total":10}' });
    expect(res.status).toBe(200);
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event).toMatchObject({
      code: 'PROXY_MUTATION',
      outcome: 'success',
      actor: 'user:u1',
      resource: 'POST /orders',
      module: 'orders',
    });
    expect(event?.detail).toMatchObject({
      method: 'POST',
      route: '/orders',
      status: 200,
      'body.customer': 'acme',
      client: 'acme-proxy',
    });
    expect(event?.detail).not.toHaveProperty('body.total');
    expect(event?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(seen[0]?.headers.traceparent).toContain(event?.traceId as string);
  });

  it('descargas: se transmiten con content-type y disposición', async () => {
    const p = await proxy();
    const res = await p.call('/download');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('a.pdf');
    expect(res.text).toBe('%PDF-1.7 contenido');
  });
});

describe('errores del upstream -> RFC 9457 sin filtrar detalles', () => {
  it('500 -> 502 genérico (sin stack ni SQL) y PROXY_UPSTREAM_ERROR', async () => {
    const p = await proxy();
    const res = await p.call('/boom');
    expect(res.status).toBe(502);
    expect(res.text).not.toContain('secrets');
    expect(res.text).not.toContain('internal.js');
    expect(res.json()).toMatchObject({ title: 'Error del servidor', status: 502 });
    expect(events.at(-1)).toMatchObject({
      code: 'PROXY_UPSTREAM_ERROR',
      outcome: 'failure',
      detail: { reason: 'upstream-500' },
    });
  });

  it('422 conserva solo el detail del problem+json; 403 y 401 se mapean sin detalles', async () => {
    const p = await proxy();
    const invalid = await p.call('/invalid');
    expect(invalid.status).toBe(422);
    expect(invalid.json().detail).toBe('total debe ser positivo');
    expect(invalid.text).not.toContain('internal-1');
    const forbidden = await p.call('/forbidden');
    expect(forbidden.status).toBe(403);
    expect(forbidden.text).not.toContain('interno');
    const unauth = await p.call('/unauth');
    expect(unauth.status).toBe(502);
    expect(unauth.text).not.toContain('credenciales');
  });

  it('SSRF: nunca sigue redirecciones del upstream', async () => {
    const p = await proxy();
    const res = await p.call('/redirect');
    expect(res.status).toBe(502);
    expect(res.headers.get('location')).toBeNull();
    expect(events.at(-1)?.detail).toMatchObject({ reason: 'upstream-redirect' });
  });

  it('reintenta solo idempotentes (GET) ante 503; no reintenta POST', async () => {
    const p = await proxy();
    expect((await p.call('/flaky')).status).toBe(200);
    expect(seen.filter((s) => s.url === '/api/flaky')).toHaveLength(2);
  });

  it('timeout -> 504; upstream caído -> 502', async () => {
    const p = await proxy();
    expect((await p.call('/slow')).status).toBe(504);
    const down = await proxy({ mode: 'none' }, { upstream: 'http://127.0.0.1:1' });
    expect((await down.call('/orders')).status).toBe(502);
  });

  it('rate limit por sesión -> 429 con Retry-After', async () => {
    const p = await proxy(
      { mode: 'none' },
      { limits: { rateLimit: { max: 2, windowMs: 60_000 } } },
    );
    expect((await p.call('/orders')).status).toBe(200);
    expect((await p.call('/orders')).status).toBe(200);
    const limited = await p.call('/orders');
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
  });
});

describe('autenticación hacia el upstream', () => {
  it('session-token reenvía el access token del IdP guardado en la sesión', async () => {
    const p = await proxy({ mode: 'session-token' });
    await p.call('/orders');
    expect(seen[0]?.headers.authorization).toBe('Bearer idp-token-1');
  });

  it('session-token vencido: refresca vía auth-bff (X-Api-Key + sid) y cachea; si falla -> 401', async () => {
    const refreshCalls: Array<{ key: unknown; body: string }> = [];
    const authBff = await listen(async (req, res) => {
      const body = await read(req);
      refreshCalls.push({ key: req.headers['x-api-key'], body });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({ accessToken: 'idp-token-2', accessTokenExpiresAt: Date.now() + 600_000 }),
      );
    });
    sessions.s1 = session({
      tokens: { accessToken: 'viejo', accessTokenExpiresAt: Date.now() - 1000 },
    });
    const p = await proxy({
      mode: 'session-token',
      refresh: { url: `${authBff}/api/auth/v1/internal/session/refresh`, apiKey: 'k-123' },
    });
    await p.call('/orders');
    await p.call('/orders');
    expect(seen.map((s) => s.headers.authorization)).toEqual([
      'Bearer idp-token-2',
      'Bearer idp-token-2',
    ]);
    expect(refreshCalls).toEqual([{ key: 'k-123', body: '{"sid":"s1"}' }]);

    const noRefresh = await proxy({ mode: 'session-token' });
    const expired = await noRefresh.call('/orders');
    expect(expired.status).toBe(401);
    expect(events.at(-1)?.detail).toMatchObject({ reason: 'session-expired' });
  });

  it('client-credentials: token corto cacheado por scope, secreto previo en rotación, nunca el del usuario', async () => {
    const tokenCalls: Array<{ auth: string; form: URLSearchParams }> = [];
    const idp = await listen(async (req, res) => {
      const form = new URLSearchParams(await read(req));
      tokenCalls.push({ auth: String(req.headers.authorization), form });
      const secret = Buffer.from(String(req.headers.authorization).slice(6), 'base64')
        .toString()
        .split(':')[1];
      if (secret !== 'secret-old') {
        res.writeHead(401);
        return void res.end('{}');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: `cc-${form.get('scope') ?? 'default'}`,
          token_type: 'Bearer',
          expires_in: 300,
        }),
      );
    });
    const p = await proxy({
      mode: 'client-credentials',
      tokenUrl: `${idp}/token`,
      clientId: 'acme-proxy',
      clientSecrets: ['secret-new', 'secret-old'],
      audience: 'core-api',
      scope: 'core:read',
    });
    await p.call('/orders');
    await p.call('/orders');
    await p.call(`/orders/${UUID}`, { method: 'PUT', body: '{"status":"x"}' });
    expect(seen.map((s) => s.headers.authorization)).toEqual([
      'Bearer cc-core:read',
      'Bearer cc-core:read',
      'Bearer cc-orders:write',
    ]);
    expect(tokenCalls.filter((c) => c.form.get('scope') === 'core:read')).toHaveLength(2);
    expect(tokenCalls[0]?.form.get('audience')).toBe('core-api');
    expect(tokenCalls[0]?.form.get('grant_type')).toBe('client_credentials');
    expect(seen.every((s) => !String(s.headers.authorization).includes('idp-token'))).toBe(true);
  });

  it('client-credentials: el IdP caído o credenciales rechazadas -> 502 sin detalles', async () => {
    const idp = await listen((_req, res) => {
      res.writeHead(401);
      res.end('{}');
    });
    const p = await proxy({
      mode: 'client-credentials',
      tokenUrl: `${idp}/token`,
      clientId: 'x',
      clientSecrets: ['mal'],
    });
    const res = await p.call('/orders');
    expect(res.status).toBe(502);
    expect(seen).toHaveLength(0);
  });

  it('token-exchange (RFC 8693): intercambia el token del usuario por uno del core', async () => {
    const forms: URLSearchParams[] = [];
    const idp = await listen(async (req, res) => {
      forms.push(new URLSearchParams(await read(req)));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ access_token: 'exchanged', token_type: 'Bearer', expires_in: 120 }));
    });
    const p = await proxy({
      mode: 'token-exchange',
      tokenUrl: `${idp}/token`,
      clientId: 'acme-proxy',
      clientSecrets: ['s'],
      audience: 'core-api',
    });
    await p.call('/orders');
    await p.call('/orders');
    expect(seen.map((s) => s.headers.authorization)).toEqual([
      'Bearer exchanged',
      'Bearer exchanged',
    ]);
    expect(forms).toHaveLength(1);
    expect(forms[0]?.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:token-exchange');
    expect(forms[0]?.get('subject_token')).toBe('idp-token-1');
    expect(forms[0]?.get('audience')).toBe('core-api');
  });

  it('legacy-basic avisa en logs y manda Basic; none no manda credencial', async () => {
    const warnings: string[] = [];
    const auth = createUpstreamAuth(
      { mode: 'legacy-basic', user: 'proxy', password: 'pw' },
      { warn: (m) => warnings.push(m) },
    );
    expect(warnings[0]).toMatch(/legacy-basic/);
    expect(await auth.headers({ session: session(), sid: 's1' })).toEqual({
      Authorization: `Basic ${Buffer.from('proxy:pw').toString('base64')}`,
    });
    const p = await proxy({ mode: 'none' });
    await p.call('/orders');
    expect(seen[0]?.headers.authorization).toBeUndefined();
  });
});

describe('aserción firmada del actor de punta a punta', () => {
  it('el core verifica la aserción: actor, ruta, método, cuerpo y traza; el replay falla', async () => {
    const pem = generateKeyPairSync('ed25519').privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }) as string;
    const signer = new ActorAssertionSigner({
      alg: 'EdDSA',
      key: pem,
      kid: 'k1',
      issuer: 'acme-proxy',
      audience: 'core-api',
    });
    const verifier = createActorVerifier({
      audience: 'core-api',
      issuer: 'acme-proxy',
      keys: { jwks: signer.publicJwks() },
      replay: new MemoryReplayCache(),
    });
    const p = await proxy({ mode: 'none' }, { assertion: signer });
    await p.call(`/orders/${UUID}`, { method: 'PUT', body: '{"status":"paid","note":"ok"}' });
    const call = seen[0];
    const verified = (await verifier.verify({
      assertion: call?.headers['x-actor-assertion'] as string,
      method: call?.method ?? '',
      url: `${upstream}${call?.url ?? ''}`,
      body: call?.body,
    })) as VerifiedActor;
    expect(verified).toMatchObject({ id: 'u1', email: 'ana@acme.test', roles: ['ops'] });
    expect(verified.permissions).toContain('orders:orders.write');
    expect(verified.traceId).toBe(
      /00-([0-9a-f]{32})-/.exec(String(call?.headers.traceparent))?.[1],
    );
    await expect(
      verifier.verify({
        assertion: call?.headers['x-actor-assertion'] as string,
        method: 'PUT',
        url: `${upstream}${call?.url ?? ''}`,
        body: call?.body,
      }),
    ).rejects.toMatchObject({ code: 'replay' });
  });

  it('GET reintentado firma una aserción nueva por intento (jti distinto)', async () => {
    const pem = generateKeyPairSync('ed25519').privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }) as string;
    const signer = new ActorAssertionSigner({
      alg: 'EdDSA',
      issuer: 'acme-proxy',
      audience: 'core-api',
      key: pem,
    });
    const p = await proxy({ mode: 'none' }, { assertion: signer });
    await p.call('/flaky');
    const [first, second] = seen.filter((s) => s.url === '/api/flaky');
    expect(first?.headers['x-actor-assertion']).not.toEqual(second?.headers['x-actor-assertion']);
  });
});

describe('inventario y JWKS', () => {
  it('/internal/routes exige API key M2M y lista las rutas declaradas', async () => {
    const hash = (await import('node:crypto')).createHash('sha256').update('inv-key').digest('hex');
    const p = await proxy({ mode: 'none' }, { serviceKeys: new Map([['ops', hash]]) });
    expect((await p.call('/internal/routes', { sid: 'none' })).status).toBe(401);
    const ok = await p.call('/internal/routes', {
      sid: 'none',
      headers: { 'x-api-key': 'inv-key' },
    });
    expect(ok.status).toBe(200);
    const body = ok.json() as { routes: Array<{ method: string; path: string }> };
    expect(body.routes.some((r) => r.method === 'GET' && r.path === '/orders')).toBe(true);
    expect(ok.text).not.toContain('/api/orders');
  });

  it('el JWKS publica solo la clave pública', async () => {
    const pem = generateKeyPairSync('ed25519').privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }) as string;
    const p = await proxy(
      { mode: 'none' },
      {
        assertion: new ActorAssertionSigner({
          alg: 'EdDSA',
          key: pem,
          kid: 'k9',
          issuer: 'i',
          audience: 'a',
        }),
      },
    );
    const res = await p.call('/.well-known/jwks.json', { sid: 'none' });
    const jwks = res.json() as { keys: Array<Record<string, unknown>> };
    expect(jwks.keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', kid: 'k9', alg: 'EdDSA' });
    expect(jwks.keys[0]).not.toHaveProperty('d');
  });
});
