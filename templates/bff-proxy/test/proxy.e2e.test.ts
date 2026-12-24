import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

// Prueba de punta a punta del BFF proxy contra un upstream falso: sesión real (store de Redis simulado), CSRF, permisos,
// allowlist de rutas y reenvío sin cookies. No necesita Redis ni red.
const MODULE = '{{MODULE}}';
const SID = 'sid-aaaaaaaaaaaaaaaaaaaa';
const UUID = '3b241101-e2bb-4255-8caf-4136c566a962';

const session = (permissions: string[]) =>
  JSON.stringify({
    sid: SID,
    userId: 'u1',
    provider: 'test',
    authMethod: 'oidc',
    username: 'ana',
    roles: [],
    permissions,
    expiresAt: Date.now() + 3_600_000,
    createdAt: Date.now(),
    tokens: { accessToken: 'idp-token', accessTokenExpiresAt: Date.now() + 3_600_000 },
  });

const seen: Array<{ method: string; url: string; headers: IncomingMessage['headers'] }> = [];
let upstream: Server;
let app: NestExpressApplication;
let base = '';
let upstreamUrl = '';
const store = new Map<string, string>();

beforeAll(async () => {
  upstream = createServer((req, res) => {
    seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'core=1' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  store.set(`knx:sess:${SID}`, session([`${MODULE}:orders.read`]));
  app = await createApp({
    quiet: true,
    session: {
      strategy: 'redis',
      redis: { get: (key) => Promise.resolve(store.get(key) ?? null) },
      // http local: sin Secure la cookie CSRF no lleva __Host- (knx_csrf).
      cookies: { prefix: 'knx', secure: false },
    },
    proxy: {
      upstream: upstreamUrl,
      auth: { mode: 'none' },
      routes: [
        { method: 'GET', path: '/orders/:id', upstreamPath: '/api/orders/:id', params: { id: 'uuid' }, permission: `${MODULE}:orders.read` },
        { method: 'POST', path: '/orders', upstreamPath: '/api/orders', permission: `${MODULE}:orders.write`, bodyAllowlist: ['note'] },
      ],
    },
  });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api/${MODULE}/v1`;
});

afterAll(async () => {
  await app.close();
  await new Promise((resolve) => upstream.close(resolve));
});

// `sec-fetch-site: same-origin` como un navegador en el mismo origen: sin Origin ni Sec-Fetch-Site una mutación con sesión es 403.
const call = (path: string, init: RequestInit = {}, cookie = `knx_sid=${SID}; knx_csrf=t`) =>
  fetch(`${base}${path}`, {
    ...init,
    headers: { cookie, 'x-csrf-token': 't', 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...init.headers },
  });

describe('{{REPO_NAME}} (proxy)', () => {
  it('health es público', async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it('sin sesión -> 401 problem+json', async () => {
    const res = await fetch(`${base}/orders/${UUID}`);
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
  });

  it('reenvía una ruta declarada sin cookies ni set-cookie del upstream', async () => {
    const res = await call(`/orders/${UUID}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    const last = seen.at(-1);
    expect(last?.url).toBe(`/api/orders/${UUID}`);
    expect(last?.headers.cookie).toBeUndefined();
  });

  it('ruta no declarada -> 404, parámetro inválido -> 400, sin permiso -> 403, sin CSRF -> 403', async () => {
    const before = seen.length;
    expect((await call('/users')).status).toBe(404);
    expect((await call('/orders/1')).status).toBe(400);
    expect((await call('/orders', { method: 'POST', body: '{"note":"a"}' })).status).toBe(403);
    expect((await call('/orders', { method: 'POST', body: '{"note":"a"}', headers: { 'x-csrf-token': '' } })).status).toBe(403);
    expect(seen).toHaveLength(before);
  });

  it('con permiso de escritura y campos permitidos reenvía; un campo no declarado se rechaza', async () => {
    store.set(`knx:sess:${SID}`, session([`${MODULE}:orders.read`, `${MODULE}:orders.write`]));
    expect((await call('/orders', { method: 'POST', body: '{"note":"hola"}' })).status).toBe(200);
    const crossSite = { 'sec-fetch-site': 'cross-site' };
    expect((await call('/orders', { method: 'POST', body: '{"note":"x"}', headers: crossSite })).status).toBe(403);
    const evil = { origin: 'https://evil.example.test' };
    expect((await call('/orders', { method: 'POST', body: '{"note":"x"}', headers: evil })).status).toBe(403);
    expect((await call('/orders', { method: 'POST', body: '{"note":"x","isAdmin":true}' })).status).toBe(400);
  });
});

describe('{{REPO_NAME}} montado por el host allinone', () => {
  it('createApp con env propio, Redis compartido y prefijo, sin tocar process.env', async () => {
    const before = process.env.PROXY_UPSTREAM_URL;
    const shared = { get: (key: string) => Promise.resolve(store.get(key) ?? null) };
    const hosted = await createApp({
      quiet: true,
      prefix: 'api/alt/v1',
      redis: shared,
      env: {
        SESSION_STRATEGY: 'redis',
        REDIS_URL: 'redis://no-se-usa:6379',
        PROXY_UPSTREAM_URL: upstreamUrl,
        PROXY_AUTH_MODE: 'none',
      },
    });
    try {
      await hosted.listen(0, '127.0.0.1');
      const url = `http://127.0.0.1:${(hosted.getHttpServer().address() as AddressInfo).port}/api/alt/v1`;
      expect((await fetch(`${url}/health`)).status).toBe(200);
      // Sin COOKIE_SECURE el default es Secure: la sesión se llama __Host-knx_sid.
      const res = await fetch(`${url}/orders/${UUID}`, { headers: { cookie: `__Host-knx_sid=${SID}` } });
      expect(res.status).toBe(200);
      expect(process.env.PROXY_UPSTREAM_URL).toBe(before);
    } finally {
      await hosted.close();
    }
  });
});
