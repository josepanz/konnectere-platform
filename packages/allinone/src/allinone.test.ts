import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  allInOneConfigFromEnv,
  createAllInOne,
  createShellHandler,
  cspOrigins,
  loadModule,
  moduleEnv,
  renderEnvJs,
  shellEnv,
  type AllInOneHost,
  type ModuleDefinition,
} from './index.js';
import { fakeBff, type FakeBffState } from './fake-bff.testing.js';

const quiet = () => undefined;

describe('allInOneConfigFromEnv', () => {
  const env = {
    ALLINONE_MODULES: 'auth, crm',
    DATABASE_URL: 'postgres://compartida-no',
    REDIS_URL: 'redis://redis:6379',
    LOG_LEVEL: 'info',
    SECRET_X: 's',
    AUTH__DATABASE_URL: 'postgres://auth',
    CRM__DATABASE_URL: 'postgres://crm',
    CRM__PREFIX: '/api/ventas/v2/',
    CRM__PACKAGE: './modules/crm',
    SHELL__APP_NAME: 'Acme',
  };

  it('arma los módulos con prefijo, origen y env aislado', () => {
    const config = allInOneConfigFromEnv(env);
    expect(config.modules.map((m) => [m.id, m.prefix, m.source, m.explicitSource])).toEqual([
      ['auth', 'api/auth/v1', 'konnectere-auth-bff', false],
      ['crm', 'api/ventas/v2', './modules/crm', true],
    ]);
    const [auth, crm] = config.modules;
    expect(auth!.env.DATABASE_URL).toBe('postgres://auth');
    expect(crm!.env.DATABASE_URL).toBe('postgres://crm');
    expect(crm!.env.REDIS_URL).toBe('redis://redis:6379');
    expect(crm!.env.PREFIX).toBeUndefined();
    expect(crm!.env.AUTH__DATABASE_URL).toBeUndefined();
    expect(crm!.env.ALLINONE_MODULES).toBeUndefined();
    expect(config.sharedRedisUrl).toBe('redis://redis:6379');
    expect(config.shell).toBeUndefined();
    expect(config.port).toBe(3000);
  });

  it('nunca comparte DATABASE_URL y en modo strict solo hereda la allowlist', () => {
    expect(moduleEnv(env, 'auth').DATABASE_URL).toBe('postgres://auth');
    expect(moduleEnv({ DATABASE_URL: 'x' }, 'auth').DATABASE_URL).toBeUndefined();
    const strict = moduleEnv({ ...env, ALLINONE_SHARED_ENV: 'SECRET_X' }, 'crm', 'strict');
    expect(strict.SECRET_X).toBe('s');
    expect(moduleEnv(env, 'crm', 'strict').SECRET_X).toBeUndefined();
    expect(moduleEnv(env, 'crm', 'strict').LOG_LEVEL).toBe('info');
    expect(moduleEnv(env, 'crm', 'inherit').SECRET_X).toBe('s');
  });

  it('shell, contenido de Redis compartido y paquete por defecto', () => {
    const config = allInOneConfigFromEnv({
      ...env,
      ALLINONE_MODULES: 'content',
      ALLINONE_SERVE_SHELL: '/app/shell',
      ALLINONE_SHARED_REDIS: 'false',
      ALLINONE_PACKAGE_PREFIX: 'acme-',
    });
    expect(config.modules[0]!.source).toBe('acme-content');
    expect(config.shell).toEqual({ dir: '/app/shell', env: { APP_NAME: 'Acme' } });
    expect(config.sharedRedisUrl).toBeUndefined();
  });

  it.each([
    [{}, /obligatorio/],
    [{ ALLINONE_MODULES: 'Auth' }, /id inválido/],
    [{ ALLINONE_MODULES: 'auth,auth' }, /repetido/],
    [{ ALLINONE_MODULES: 'shell' }, /reservado/],
    [{ ALLINONE_MODULES: 'a,b', B__PREFIX: 'api/a/v1/x' }, /superpuestos/],
    [{ ALLINONE_MODULES: 'a', A__PREFIX: 'health/a' }, /no puede empezar/],
    [{ ALLINONE_MODULES: 'a', A__PREFIX: 'api/../x' }, /PREFIX inválido/],
    [{ ALLINONE_MODULES: 'a', ALLINONE_ENV_MODE: 'x' }, /ALLINONE_ENV_MODE/],
    [{ ALLINONE_MODULES: 'a', ALLINONE_SHARED_REDIS: 'true' }, /requiere REDIS_URL/],
    [{ ALLINONE_MODULES: 'a', PORT: '0' }, /PORT/],
  ])('rechaza configuración inválida %#', (bad, error) => {
    expect(() => allInOneConfigFromEnv(bad)).toThrow(error);
  });
});

function get(url: string, path = ''): Promise<{ status: number; body: string; headers: Headers }> {
  return fetch(`${url}${path}`).then(async (res) => ({
    status: res.status,
    body: await res.text(),
    headers: res.headers,
  }));
}

describe('createAllInOne con BFFs falsos', () => {
  let host: AllInOneHost | undefined;
  afterEach(async () => {
    await host?.close();
    host = undefined;
  });

  const state = (extra: Partial<FakeBffState> = {}): FakeBffState => ({
    created: [],
    closed: [],
    ready: true,
    ...extra,
  });

  async function start(defs: ModuleDefinition[], extra = {}) {
    host = await createAllInOne({ modules: defs, log: quiet, ...extra });
    const { port } = await host.listen(0, '127.0.0.1');
    return `http://127.0.0.1:${port}`;
  }

  it('monta cada BFF bajo su prefijo, con su env, Redis y logger compartidos', async () => {
    const s = state();
    const redis = { quit: vi.fn(async () => 'OK') };
    const signal = vi.fn();
    const before = process.listenerCount('SIGTERM');
    const url = await start(
      [
        {
          id: 'auth',
          prefix: 'api/auth/v1',
          env: { DATABASE_URL: 'db-auth', LOG_LEVEL: 'info' },
          createApp: fakeBff('auth', s, signal),
        },
        {
          id: 'crm',
          prefix: 'api/crm/v1',
          env: { DATABASE_URL: 'db-crm' },
          createApp: fakeBff('crm', s, signal),
        },
      ],
      { redis, ownsRedis: true, logger: { log: quiet } },
    );
    expect(process.listenerCount('SIGTERM')).toBe(before);
    expect(s.created.map((c) => c.prefix)).toEqual(['api/auth/v1', 'api/crm/v1']);
    expect(s.created.every((c) => c.logger !== undefined)).toBe(true);
    expect(JSON.parse((await get(url, '/api/auth/v1/whoami')).body)).toEqual({
      id: 'auth',
      db: 'db-auth',
      shared: 'info',
      redis: true,
    });
    expect(JSON.parse((await get(url, '/api/crm/v1/whoami?x=1')).body).db).toBe('db-crm');
    const missing = await get(url, '/api/otro/v1/x');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('content-type')).toContain('application/problem+json');
    expect(host!.modules).toEqual([
      { id: 'auth', prefix: 'api/auth/v1' },
      { id: 'crm', prefix: 'api/crm/v1' },
    ]);

    await host!.close();
    expect(s.closed).toEqual(['crm', 'auth']);
    expect(redis.quit).toHaveBeenCalledOnce();
    await host!.close();
    expect(s.closed).toEqual(['crm', 'auth']);
    host = undefined;
  });

  it('health agregado: liveness, readiness (con fallback a /health) y 503 si un módulo no está listo', async () => {
    const auth = state();
    const proxy = state({ noReady: true });
    const crm = state({ ready: false });
    const url = await start([
      { id: 'auth', prefix: 'api/auth/v1', env: {}, createApp: fakeBff('auth', auth) },
      { id: 'orders', prefix: 'api/orders/v1', env: {}, createApp: fakeBff('orders', proxy) },
      { id: 'crm', prefix: 'api/crm/v1', env: {}, createApp: fakeBff('crm', crm) },
    ]);
    const live = await get(url, '/health');
    expect(live.status).toBe(200);
    expect(JSON.parse(live.body).status).toBe('ok');
    const ready = await get(url, '/health/ready');
    expect(ready.status).toBe(503);
    expect(JSON.parse(ready.body).modules).toEqual({
      auth: { status: 'ok', httpStatus: 200 },
      orders: { status: 'ok', httpStatus: 200 },
      crm: { status: 'error', httpStatus: 503 },
    });
    crm.ready = true;
    expect((await get(url, '/health/ready')).status).toBe(200);
  });

  it('sin escuchar, el health informa el error', async () => {
    host = await createAllInOne({
      modules: [{ id: 'a', prefix: 'api/a/v1', env: {}, createApp: fakeBff('a', state()) }],
      log: quiet,
    });
    expect((await host.health('live')).modules.a).toEqual({
      status: 'error',
      error: 'host sin escuchar',
    });
  });

  it('apagado ordenado: termina lo que está en curso antes de cerrar los BFF', async () => {
    const s = state({ delayMs: 150 });
    const url = await start([{ id: 'a', prefix: 'api/a/v1', env: {}, createApp: fakeBff('a', s) }]);
    const inFlight = get(url, '/api/a/v1/whoami');
    await new Promise((r) => setTimeout(r, 30));
    const closing = host!.close();
    expect((await inFlight).status).toBe(200);
    await closing;
    expect(s.closed).toEqual(['a']);
    expect((await host!.health('ready')).modules.a?.error).toBe('apagando');
    host = undefined;
  });

  it('si un módulo falla al montar, cierra los ya montados e informa cuál', async () => {
    const s = state();
    await expect(
      createAllInOne({
        log: quiet,
        modules: [
          { id: 'a', prefix: 'api/a/v1', env: {}, createApp: fakeBff('a', s) },
          {
            id: 'b',
            prefix: 'api/b/v1',
            env: {},
            createApp: () => Promise.reject(new Error('falta DATABASE_URL')),
          },
        ],
      }),
    ).rejects.toThrow(/no se pudo montar b: falta DATABASE_URL/);
    expect(s.closed).toEqual(['a']);
  });

  it('rechaza una app sin request listener', async () => {
    const close = vi.fn(async () => undefined);
    await expect(
      createAllInOne({
        log: quiet,
        modules: [
          {
            id: 'a',
            prefix: 'api/a/v1',
            env: {},
            createApp: async () => ({ close, getHttpAdapter: () => ({ getInstance: () => ({}) }) }),
          },
        ],
      }),
    ).rejects.toThrow(/request listener/);
    expect(close).toHaveBeenCalled();
  });
});

describe('shell estático (ALLINONE_SERVE_SHELL)', () => {
  let dir: string;
  let host: AllInOneHost | undefined;
  afterEach(async () => {
    await host?.close();
    host = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  function build(): string {
    dir = mkdtempSync(join(tmpdir(), 'knx-allinone-shell-'));
    mkdirSync(join(dir, 'dist', 'assets'), { recursive: true });
    mkdirSync(join(dir, 'dist', 'config'), { recursive: true });
    writeFileSync(join(dir, 'dist', 'index.html'), '<!doctype html><title>shell</title>');
    writeFileSync(join(dir, 'dist', 'assets', 'app-abc.js'), 'console.log(1)');
    writeFileSync(
      join(dir, 'dist', 'config', 'remotes.json'),
      JSON.stringify([{ id: 'crm', url: 'https://cdn.acme.test/crm/remoteEntry.js' }]),
    );
    writeFileSync(join(dir, 'secret.txt'), 'no');
    return join(dir, 'dist');
  }

  async function serve(env = {}) {
    host = await createAllInOne({
      log: quiet,
      modules: [
        {
          id: 'auth',
          prefix: 'api/auth/v1',
          env: {},
          createApp: fakeBff('auth', { created: [], closed: [], ready: true }),
        },
      ],
      shell: createShellHandler(build(), env),
    });
    const { port } = await host.listen(0, '127.0.0.1');
    return port;
  }

  const raw = (port: number, path: string, method = 'GET') =>
    new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });

  it('sirve assets, fallback SPA, env.js y remotes.json con cabeceras de seguridad', async () => {
    const port = await serve({
      APP_NAME: 'Acme </script>',
      CSP_EXTRA_ORIGINS: 'https://x.acme.test bad',
    });
    const url = `http://127.0.0.1:${port}`;
    const asset = await get(url, '/assets/app-abc.js');
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect(asset.headers.get('content-type')).toContain('text/javascript');
    const route = await get(url, '/crm/contacts/42');
    expect(route.body).toContain('<title>shell</title>');
    expect(route.headers.get('cache-control')).toContain('no-store');
    const csp = route.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("script-src 'self' https://cdn.acme.test https://x.acme.test;");
    expect(csp).not.toContain('bad');
    expect(route.headers.get('x-frame-options')).toBe('DENY');
    const envJs = await get(url, '/config/env.js');
    expect(envJs.body).toContain('"APP_NAME": "Acme \\u003c/script>"');
    expect((await get(url, '/config/remotes.json')).body).toContain('cdn.acme.test');
    expect((await get(url, '/api/auth/v1/health')).status).toBe(200);
    expect((await get(url, '/assets/no-existe.js')).status).toBe(404);
    expect((await get(url, '/healthz')).body).toBe('ok');
  });

  it('no sale de la carpeta ni atiende métodos que no son GET/HEAD', async () => {
    const port = await serve();
    expect(await raw(port, '/../secret.txt')).toBe(404);
    expect(await raw(port, '/%2e%2e/secret.txt')).toBe(404);
    expect(await raw(port, '/..%5csecret.txt')).toBe(404);
    expect(await raw(port, '/%E0%A4%A')).toBe(404);
    expect(await raw(port, '/index.html', 'POST')).toBe(404);
    expect(await raw(port, '/index.html', 'HEAD')).toBe(200);
  });

  it('falla al arrancar si la carpeta no tiene index.html', () => {
    expect(() => createShellHandler(join(tmpdir(), 'no-existe-knx'))).toThrow(/index.html/);
  });

  it('cspOrigins y renderEnvJs', () => {
    expect(cspOrigins('no-json', 'https://a.acme.test')).toEqual(['https://a.acme.test']);
    expect(renderEnvJs({ APP_NAME: 'A', OTRA: 'x', OTEL_WEB_ENABLED: 'true' })).toContain(
      '"OTEL_WEB_ENABLED": "true"',
    );
    expect(renderEnvJs({ OTRA: 'x' })).not.toContain('OTRA');
  });

  it('COOKIE_PREFIX compartido llega a config/env.js y a los módulos en modo strict', () => {
    expect(shellEnv({ COOKIE_PREFIX: 'acme', SHELL__APP_NAME: 'A' })).toEqual({
      APP_NAME: 'A',
      COOKIE_PREFIX: 'acme',
    });
    expect(shellEnv({ COOKIE_PREFIX: 'acme', SHELL__COOKIE_PREFIX: 'otro' }).COOKIE_PREFIX).toBe(
      'otro',
    );
    expect(renderEnvJs({ COOKIE_PREFIX: 'acme' })).toContain('"COOKIE_PREFIX": "acme"');
    expect(moduleEnv({ COOKIE_PREFIX: 'acme', OTRA: 'x' }, 'crm', 'strict')).toEqual({
      COOKIE_PREFIX: 'acme',
    });
  });
});

describe('loadModule', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function bff(dir: string, exportsApp: unknown = { './app': { default: './dist/app.js' } }) {
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'x', type: 'module', exports: exportsApp }),
    );
    writeFileSync(
      join(dir, 'dist', 'app.js'),
      'export async function createApp() { return null; }\n',
    );
  }
  const spec = (source: string, explicitSource = true) => ({
    id: 'crm',
    prefix: 'api/crm/v1',
    source,
    explicitSource,
    env: { A: '1' },
  });

  it('carga createApp desde una carpeta explícita o desde <modulesDir>/<id>', async () => {
    root = mkdtempSync(join(tmpdir(), 'knx-allinone-load-'));
    bff(join(root, 'bffs', 'crm'));
    bff(join(root, 'modules', 'crm'));
    const explicit = await loadModule(spec('./bffs/crm'), { root });
    expect(typeof explicit.createApp).toBe('function');
    expect(explicit.env).toEqual({ A: '1' });
    const fromDir = await loadModule(spec('acme-crm-bff', false), { root });
    expect(fromDir.prefix).toBe('api/crm/v1');
  });

  it('errores claros: paquete ausente, sin ./app y sin createApp', async () => {
    root = mkdtempSync(join(tmpdir(), 'knx-allinone-load-'));
    writeFileSync(join(root, 'package.json'), '{}');
    await expect(loadModule(spec('acme-crm-bff', false), { root })).rejects.toThrow(
      /no se encontró acme-crm-bff\/app/,
    );
    bff(join(root, 'sin-app'), {});
    await expect(loadModule(spec('./sin-app'), { root })).rejects.toThrow(/no exporta "\.\/app"/);
    await expect(loadModule(spec('./nada'), { root })).rejects.toThrow(/no hay package.json/);
    bff(join(root, 'vacio'));
    writeFileSync(join(root, 'vacio', 'dist', 'app.js'), 'export const x = 1;\n');
    await expect(loadModule(spec('./vacio'), { root })).rejects.toThrow(/no exporta createApp/);
  });
});
