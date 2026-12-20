import { EventEmitter } from 'node:events';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { collectProblems } from './diagnostics.js';
import { konnectereConfig } from './config.js';
import { escapeRegExp, LABELS, userMenuLabel } from './labels.js';
import { denyUnmockedApi, mockJson, mockSession, problem, setRuntimeEnv } from './mocks.js';
import {
  defaultCredentials,
  seedMockSession,
  seedSessionCookies,
  sessionFixture,
} from './session.js';

describe('labels', () => {
  it('reconocen los textos base en es y en', () => {
    expect(LABELS.navigation.test('Navegación principal')).toBe(true);
    expect(LABELS.navigation.test('Main navigation')).toBe(true);
    expect(LABELS.logout.test('Sign out')).toBe(true);
    expect(LABELS.themes.dark.test('Oscuro')).toBe(true);
    expect(LABELS.login.submit.test('Iniciar sesión')).toBe(true);
  });
  it('userMenuLabel escapa el nombre', () => {
    expect(userMenuLabel('Ana (QA)').test('Menú de Ana (QA)')).toBe(true);
    expect(userMenuLabel('Ana (QA)').test('Ana (QA) menu')).toBe(true);
    expect(userMenuLabel('Ana').test('Menú de Anabel')).toBe(false);
    expect(escapeRegExp('a.b*')).toBe('a\\.b\\*');
  });
});

describe('konnectereConfig', () => {
  it('con mocks: excluye @real, baseURL de preview y webServer', () => {
    const config = konnectereConfig({ webServer: 'pnpm preview', env: {} });
    expect(config.grepInvert).toEqual(/@real/);
    expect(config.use?.baseURL).toBe('http://localhost:4173');
    expect(config.use?.trace).toBe('retain-on-failure');
    expect(config.retries).toBe(0);
    expect(config.webServer).toEqual([
      expect.objectContaining({ command: 'pnpm preview', url: 'http://localhost:4173' }),
    ]);
  });
  it('E2E_REAL y CI: solo @real, reintento, forbidOnly y service workers bloqueados si se pide', () => {
    const config = konnectereConfig({
      env: { E2E_REAL: 'true', CI: '1' },
      blockServiceWorkers: true,
      extraWebServers: { command: 'remote', url: 'http://localhost:4175' },
    });
    expect(config.grep).toEqual(/@real/);
    expect(config.use?.baseURL).toBe('http://localhost:5173');
    expect(config.use?.serviceWorkers).toBe('block');
    expect(config.retries).toBe(1);
    expect(config.forbidOnly).toBe(true);
    expect(config.webServer).toEqual([{ command: 'remote', url: 'http://localhost:4175' }]);
  });
  it('E2E_BASE_URL apunta a un sitio ya levantado', () => {
    expect(konnectereConfig({ env: { E2E_BASE_URL: 'https://qa.acme.test' } }).use?.baseURL).toBe(
      'https://qa.acme.test',
    );
  });
});

describe('session', () => {
  it('credenciales por defecto y sesión de prueba', () => {
    expect(defaultCredentials({})).toEqual({ user: 'demo', password: 'demo' });
    expect(defaultCredentials({ E2E_USER: 'ana', E2E_PASSWORD: 'x' })).toEqual({
      user: 'ana',
      password: 'x',
    });
    const s = sessionFixture({ permissions: ['crm:contacts.read'] });
    expect(s.permissions).toEqual(['crm:contacts.read']);
    expect(s.expiresAt).toBeGreaterThan(Date.now());
  });
  it('seedSessionCookies deja knx_sid httpOnly y knx_csrf', async () => {
    const addCookies = vi.fn(async () => undefined);
    const out = await seedSessionCookies({ addCookies } as unknown as BrowserContext, {
      baseURL: 'http://localhost:4173',
      sid: 'sid-1',
    });
    expect(out.sid).toBe('sid-1');
    const [cookies] = addCookies.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
    expect(cookies.map((c) => [c.name, c.httpOnly ?? false])).toEqual([
      ['knx_sid', true],
      ['knx_csrf', false],
    ]);
  });
  it('seedMockSession siembra o limpia sessionStorage', async () => {
    const addInitScript = vi.fn(async () => undefined);
    const page = { addInitScript } as unknown as Page;
    await seedMockSession(page, sessionFixture({ userId: 'x' }));
    await seedMockSession(page, null, 'otra');
    const [, first] = addInitScript.mock.calls[0] as unknown as [unknown, [string, string]];
    expect(first[0]).toBe('knx:mock:session');
    expect(JSON.parse(first[1]).userId).toBe('x');
    expect((addInitScript.mock.calls[1] as unknown as [unknown, unknown[]])[1]).toEqual([
      'otra',
      null,
    ]);
  });
});

type Handler = (route: Route) => Promise<void>;
function fakePage() {
  const routes: Array<[string | RegExp, Handler]> = [];
  const page = {
    route: vi.fn(async (url: string | RegExp, handler: Handler) => {
      routes.push([url, handler]);
    }),
    addInitScript: vi.fn(async () => undefined),
  } as unknown as Page;
  const call = async (method: string, url = 'http://localhost/api/x') => {
    const fulfilled: Array<Record<string, unknown>> = [];
    const fallback = vi.fn(async () => undefined);
    const route = {
      request: () => ({ method: () => method, url: () => url }),
      fulfill: async (r: Record<string, unknown>) => {
        fulfilled.push(r);
      },
      fallback,
    } as unknown as Route;
    await routes.at(-1)![1](route);
    return { fulfilled, fallback };
  };
  return { page, routes, call };
}

describe('mocks', () => {
  it('mockJson responde el método pedido y deja pasar los demás', async () => {
    const { page, call } = fakePage();
    await mockJson(page, 'post', '**/api/x', { status: 201, body: { id: 1 } });
    const ok = await call('POST');
    expect(ok.fulfilled[0]).toMatchObject({
      status: 201,
      contentType: 'application/json',
      body: '{"id":1}',
    });
    const other = await call('GET');
    expect(other.fallback).toHaveBeenCalled();
  });
  it('mockSession: sesión o 401 problem+json', async () => {
    const { page, routes, call } = fakePage();
    await mockSession(page, null, { authBase: '/api/auth/v2' });
    expect(routes[0]![0]).toBe('**/api/auth/v2/session');
    const res = await call('GET');
    expect(res.fulfilled[0]).toMatchObject({
      status: 401,
      contentType: 'application/problem+json',
    });
    expect(problem(404, 'Not Found', 'x')).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'x',
    });
  });
  it('denyUnmockedApi corta con 501 y lista lo bloqueado', async () => {
    const { page, call } = fakePage();
    const blocked = await denyUnmockedApi(page);
    const res = await call('DELETE', 'http://localhost/api/crm/v1/x?y=1');
    expect(res.fulfilled[0]).toMatchObject({ status: 501 });
    expect(blocked).toEqual(['DELETE /api/crm/v1/x']);
  });
  it('setRuntimeEnv inyecta la config antes de cargar', async () => {
    const { page } = fakePage();
    await setRuntimeEnv(page, { APP_NAME: 'Acme' });
    expect(page.addInitScript).toHaveBeenCalledWith(expect.any(Function), { APP_NAME: 'Acme' });
  });
});

describe('collectProblems', () => {
  it('junta errores de consola, pageerror y 5xx; ignora el 401 esperado', () => {
    const emitter = new EventEmitter();
    const problems = collectProblems(emitter as unknown as Page, { ignore: [/ruido/] });
    emitter.emit('console', { type: () => 'error', text: () => 'falló X' });
    emitter.emit('console', { type: () => 'error', text: () => 'status of 401' });
    emitter.emit('console', { type: () => 'warning', text: () => 'aviso' });
    emitter.emit('console', { type: () => 'error', text: () => 'ruido' });
    emitter.emit('pageerror', new Error('boom'));
    emitter.emit('response', { status: () => 503, url: () => 'http://x/api' });
    emitter.emit('response', { status: () => 404, url: () => 'http://x/nada' });
    expect(problems).toEqual(['console: falló X', 'pageerror: boom', 'http 503: http://x/api']);
  });
});
