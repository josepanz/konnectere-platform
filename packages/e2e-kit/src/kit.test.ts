import { EventEmitter } from 'node:events';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { collectProblems } from './diagnostics.js';
import { e2ePorts, konnectereConfig } from './config.js';
import { escapeRegExp, LABELS, userMenuLabel } from './labels.js';
import { denyUnmockedApi, mockJson, mockSession, problem, setRuntimeEnv } from './mocks.js';
import { ShellPage } from './shell.js';
import {
  defaultCredentials,
  e2eCookieNames,
  loginViaApi,
  loginWithForm,
  mergeCredentials,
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

describe('puertos (E2E_PORT / E2E_REMOTE_PORT)', () => {
  it('defaults 4173/4175 (5173 con E2E_REAL) y la opción port', () => {
    expect(e2ePorts({}, {})).toEqual({ port: 4173, remotePort: 4175 });
    expect(e2ePorts({}, { E2E_REAL: 'true' })).toEqual({ port: 5173, remotePort: 4175 });
    expect(e2ePorts({ port: 4500, remotePort: 4501 }, {})).toEqual({
      port: 4500,
      remotePort: 4501,
    });
  });
  it('el env pisa la opción; vacío se ignora; inválido falla', () => {
    expect(
      e2ePorts({ port: 4500 }, { E2E_PORT: '5300', E2E_REMOTE_PORT: '5301', E2E_REAL: 'true' }),
    ).toEqual({ port: 5300, remotePort: 5301 });
    expect(e2ePorts({}, { E2E_PORT: ' ' }).port).toBe(4173);
    expect(() => e2ePorts({}, { E2E_PORT: '4173x' })).toThrow(/E2E_PORT inválido/);
    expect(() => e2ePorts({}, { E2E_REMOTE_PORT: '70000' })).toThrow(/E2E_REMOTE_PORT/);
  });
  it('konnectereConfig usa E2E_PORT en baseURL y pasa los puertos a los comandos', () => {
    const config = konnectereConfig({
      env: { E2E_PORT: '5300', E2E_REMOTE_PORT: '5301' },
      webServer: ({ port }) => `vite preview --port ${port} --strictPort`,
      extraWebServers: ({ remotePort }) => [
        { command: `remote --port ${remotePort}`, url: `http://localhost:${remotePort}` },
      ],
    });
    expect(config.use?.baseURL).toBe('http://localhost:5300');
    expect(config.webServer).toEqual([
      expect.objectContaining({
        command: 'vite preview --port 5300 --strictPort',
        url: 'http://localhost:5300',
      }),
      { command: 'remote --port 5301', url: 'http://localhost:5301' },
    ]);
  });
});

describe('session', () => {
  it('mergeCredentials ignora undefined (no pisa los defaults)', () => {
    expect(
      mergeCredentials({ user: 'demo', password: 'demo' }, { user: undefined, password: 'x' }),
    ).toEqual({ user: 'demo', password: 'x' });
    expect(mergeCredentials(undefined, { user: 'ana' }, {})).toEqual({ user: 'ana' });
  });
  it('loginWithForm con credenciales undefined usa los defaults', async () => {
    const filled: string[] = [];
    const locator = {
      first: () => locator,
      fill: async (v: string) => {
        filled.push(v);
      },
      click: async () => undefined,
    };
    const page = { getByLabel: () => locator, getByRole: () => locator } as unknown as Page;
    vi.stubEnv('E2E_USER', 'ana');
    vi.stubEnv('E2E_PASSWORD', 'secreto');
    try {
      await loginWithForm(page, { user: undefined, password: undefined });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(filled).toEqual(['ana', 'secreto']);
  });
  it('loginViaApi con credenciales undefined manda los defaults', async () => {
    const post = vi.fn(async () => ({ ok: () => true, json: async () => ({ ok: 1 }) }));
    const page = {
      context: () => ({ addCookies: async () => undefined }),
      request: { post },
    } as unknown as Page;
    await loginViaApi(page, { baseURL: 'http://localhost:4173', user: undefined });
    const [url, init] = post.mock.calls[0] as unknown as [string, { data: unknown }];
    expect(url).toBe('http://localhost:4173/api/auth/v1/login/local');
    expect(init.data).toEqual({
      identifier: defaultCredentials().user,
      password: defaultCredentials().password,
    });
  });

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
  it('cookies con COOKIE_PREFIX propio (argumento o E2E_COOKIE_PREFIX)', async () => {
    expect(e2eCookieNames(undefined, {})).toEqual({ session: 'knx_sid', csrf: 'knx_csrf' });
    expect(e2eCookieNames(undefined, { E2E_COOKIE_PREFIX: 'acme' }).csrf).toBe('acme_csrf');
    expect(() => e2eCookieNames('Mal')).toThrow(/inválido/);
    expect(e2eCookieNames('acme', {}, 'https://app.acme.test').csrf).toBe('__Host-acme_csrf');
    const addCookies = vi.fn(async () => undefined);
    await seedSessionCookies({ addCookies } as unknown as BrowserContext, {
      baseURL: 'http://localhost:4173',
      sid: 'sid-1',
      cookiePrefix: 'acme',
    });
    const [cookies] = addCookies.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
    expect(cookies.map((c) => c.name)).toEqual(['acme_sid', 'acme_csrf']);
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

describe('ShellPage', () => {
  function fakeNav(visible: boolean) {
    const calls: string[] = [];
    const item = {
      first: () => item,
      isVisible: async () => visible,
      waitFor: async () => {
        calls.push('wait');
      },
      click: async () => {
        calls.push('click-item');
      },
    };
    const groupButton = {
      click: async () => {
        calls.push('click-group');
      },
    };
    const nav = { getByText: () => item, getByRole: () => groupButton };
    const page = { getByRole: () => nav } as unknown as Page;
    return { shell: new ShellPage(page), calls };
  }
  it('revealNavItem despliega el grupo plegado sin hacer click en el ítem', async () => {
    const { shell, calls } = fakeNav(false);
    await shell.revealNavItem('Contactos', 'CRM');
    expect(calls).toEqual(['click-group', 'wait']);
  });
  it('revealNavItem no toca el grupo si el ítem ya se ve; openNavItem además navega', async () => {
    const { shell, calls } = fakeNav(true);
    await shell.revealNavItem('Contactos', 'CRM');
    await shell.openNavItem('Contactos', 'CRM');
    expect(calls).toEqual(['wait', 'wait', 'click-item']);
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
