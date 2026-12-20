import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Env } from './config.js';
import type { ShellHandler } from './shell.js';

/** Lo que el host usa de una `NestExpressApplication` (o de un BFF falso en tests). */
export interface BffApp {
  init?(): Promise<unknown>;
  close(): Promise<unknown>;
  getHttpAdapter(): { getInstance(): unknown };
}

/** Opciones que el host pasa a `createApp` de cada BFF (ver `docs/guide/un-solo-proceso.md` de cada repo). */
export interface CreateAppArgs {
  env: Env;
  prefix: string;
  redis?: unknown;
  logger?: unknown;
}

export type CreateAppFn = (options: CreateAppArgs) => Promise<BffApp>;

export interface ModuleDefinition {
  id: string;
  /** Sin barras extremas: `api/crm/v1`. */
  prefix: string;
  env: Env;
  createApp: CreateAppFn;
}

export type LogFn = (level: 'info' | 'warn' | 'error', message: string) => void;

export interface AllInOneOptions {
  modules: ModuleDefinition[];
  /** Cliente Redis compartido que se pasa a cada `createApp` (`redis`). */
  redis?: unknown;
  /** Si `true`, el host cierra `redis` (`quit`) al apagar. */
  ownsRedis?: boolean;
  /** Logger compartido que se pasa a cada `createApp` (`logger`). */
  logger?: unknown;
  /** Servir el build estático del shell para las rutas que no son de un BFF. */
  shell?: ShellHandler;
  shutdownTimeoutMs?: number;
  healthTimeoutMs?: number;
  log?: LogFn;
}

export interface ModuleHealth {
  status: 'ok' | 'error';
  httpStatus?: number;
  error?: string;
}

export interface HealthReport {
  status: 'ok' | 'error';
  modules: Record<string, ModuleHealth>;
}

export interface AllInOneHost {
  readonly server: Server;
  readonly handler: RequestListener;
  readonly modules: ReadonlyArray<{ id: string; prefix: string }>;
  listen(port: number, host?: string): Promise<AddressInfo>;
  health(kind: 'live' | 'ready'): Promise<HealthReport>;
  /** Apagado ordenado (idempotente): deja de aceptar, espera lo en curso, cierra los BFF al revés y Redis. */
  close(): Promise<void>;
}

interface Mounted {
  id: string;
  prefix: string;
  app: BffApp;
  listener: RequestListener;
}

/** Señales que `enableShutdownHooks()` de Nest escucha por app: el host las administra por todas. */
const SHUTDOWN_SIGNALS: NodeJS.Signals[] = [
  'SIGHUP',
  'SIGINT',
  'SIGQUIT',
  'SIGILL',
  'SIGTRAP',
  'SIGABRT',
  'SIGBUS',
  'SIGFPE',
  'SIGSEGV',
  'SIGUSR2',
  'SIGTERM',
];

const consoleLog: LogFn = (level, message) => {
  const line = JSON.stringify({
    level,
    time: new Date().toISOString(),
    context: 'allinone',
    message,
  });
  (level === 'info' ? process.stdout : process.stderr).write(`${line}\n`);
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Crea cada app sin dejar que registre sus propios listeners de señales: con N BFF cada uno cerraría el proceso
 * (`process.kill`) al terminar su propio `close`, sin esperar a los demás.
 */
async function withoutSignalHooks<T>(build: () => Promise<T>): Promise<T> {
  const before = new Map(SHUTDOWN_SIGNALS.map((s) => [s, new Set(process.listeners(s))]));
  try {
    return await build();
  } finally {
    for (const signal of SHUTDOWN_SIGNALS)
      for (const listener of process.listeners(signal))
        if (!before.get(signal)?.has(listener)) process.removeListener(signal, listener);
  }
}

function matches(path: string, prefix: string): boolean {
  const base = `/${prefix}`;
  return path === base || path.startsWith(`${base}/`);
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  type = 'application/json',
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`,
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

function notFound(res: ServerResponse, path: string): void {
  sendJson(
    res,
    404,
    { type: 'about:blank', title: 'Not Found', status: 404, instance: path },
    'application/problem+json',
  );
}

async function closeApps(mounted: Mounted[], options: AllInOneOptions, log: LogFn): Promise<void> {
  for (const m of [...mounted].reverse()) {
    try {
      await m.app.close();
      log('info', `módulo ${m.id} cerrado`);
    } catch (error) {
      log('error', `módulo ${m.id}: error al cerrar: ${errorText(error)}`);
    }
  }
  if (options.ownsRedis && options.redis) {
    try {
      await (options.redis as { quit?: () => Promise<unknown> }).quit?.();
    } catch {
      // Puede haberlo cerrado ya un BFF con una versión de bff-kit que cierra el cliente inyectado.
    }
  }
}

async function mountOne(def: ModuleDefinition, options: AllInOneOptions): Promise<Mounted> {
  const app = await withoutSignalHooks(async () => {
    const created = await def.createApp({
      env: def.env,
      prefix: def.prefix,
      ...(options.redis === undefined ? {} : { redis: options.redis }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    await created.init?.();
    return created;
  });
  const listener = app.getHttpAdapter().getInstance();
  if (typeof listener !== 'function') {
    await app.close().catch(() => undefined);
    throw new Error('la app no expone un request listener (¿adaptador Express?)');
  }
  return { id: def.id, prefix: def.prefix, app, listener: listener as RequestListener };
}

/** Health de un módulo por loopback HTTP (`<prefijo>/health[/ready]`); un BFF sin `health/ready` cae a `health`. */
async function probe(
  baseUrl: string | undefined,
  m: Mounted,
  kind: 'live' | 'ready',
  timeoutMs: number,
): Promise<ModuleHealth> {
  if (!baseUrl) return { status: 'error', error: 'host sin escuchar' };
  const paths = kind === 'ready' ? ['health/ready', 'health'] : ['health'];
  try {
    for (const [index, path] of paths.entries()) {
      const res = await fetch(`${baseUrl}/${m.prefix}/${path}`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: 'application/json' },
      });
      await res.body?.cancel();
      if (res.status === 404 && index < paths.length - 1) continue;
      return { status: res.ok ? 'ok' : 'error', httpStatus: res.status };
    }
    return { status: 'error', error: 'sin ruta de health' };
  } catch (error) {
    return { status: 'error', error: errorText(error) };
  }
}

/** Deja de aceptar conexiones y espera lo en curso hasta `timeoutMs`; después corta. */
async function drain(server: Server, timeoutMs: number, log: LogFn): Promise<void> {
  if (!server.listening) return;
  const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
    timer.unref();
  });
  if ((await Promise.race([stopped, timedOut])) === 'timeout') {
    log('warn', `requests en curso tras ${timeoutMs} ms: se cortan`);
    server.closeAllConnections();
    await stopped;
  }
  clearTimeout(timer);
}

function loopbackUrl(host: string, port: number): string {
  const loopback = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  return `http://${loopback.includes(':') ? `[${loopback}]` : loopback}:${port}`;
}

async function mountAll(mounted: Mounted[], options: AllInOneOptions, log: LogFn): Promise<void> {
  for (const def of options.modules) {
    try {
      mounted.push(await mountOne(def, options));
      log('info', `módulo ${def.id} montado en /${def.prefix}`);
    } catch (error) {
      await closeApps(mounted, options, log);
      throw new Error(`allinone: no se pudo montar ${def.id}: ${errorText(error)}`, {
        cause: error,
      });
    }
  }
}

export async function createAllInOne(options: AllInOneOptions): Promise<AllInOneHost> {
  const log = options.log ?? consoleLog;
  const healthTimeoutMs = options.healthTimeoutMs ?? 3_000;
  const mounted: Mounted[] = [];
  let closing: Promise<void> | undefined;
  let shuttingDown = false;
  let baseUrl: string | undefined;
  await mountAll(mounted, options, log);

  const health = async (kind: 'live' | 'ready'): Promise<HealthReport> => {
    if (shuttingDown)
      return {
        status: 'error',
        modules: Object.fromEntries(
          mounted.map((m) => [m.id, { status: 'error', error: 'apagando' }]),
        ),
      };
    const results = await Promise.all(
      mounted.map(async (m) => [m.id, await probe(baseUrl, m, kind, healthTimeoutMs)] as const),
    );
    return {
      status: results.every(([, r]) => r.status === 'ok') ? 'ok' : 'error',
      modules: Object.fromEntries(results),
    };
  };

  const handler: RequestListener = (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const target = mounted.find((m) => matches(path, m.prefix));
    if (target) {
      target.listener(req, res);
      return;
    }
    if ((path === '/health' || path === '/health/ready') && req.method === 'GET') {
      void health(path === '/health' ? 'live' : 'ready').then(
        (report) => sendJson(res, report.status === 'ok' ? 200 : 503, report),
        (error: unknown) => sendJson(res, 503, { status: 'error', error: errorText(error) }),
      );
      return;
    }
    if (options.shell?.(req, res)) return;
    notFound(res, path);
  };

  const server = createServer(handler);

  return {
    server,
    handler,
    modules: mounted.map(({ id, prefix }) => ({ id, prefix })),
    listen: (port, host = '0.0.0.0') =>
      new Promise<AddressInfo>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const address = server.address() as AddressInfo;
          baseUrl = loopbackUrl(host, address.port);
          log(
            'info',
            `escuchando en ${host}:${address.port} (${mounted.map((m) => m.id).join(', ')})`,
          );
          resolve(address);
        });
      }),
    health,
    close: () => {
      closing ??= (async () => {
        shuttingDown = true;
        log('info', 'apagado ordenado: sin conexiones nuevas');
        await drain(server, options.shutdownTimeoutMs ?? 10_000, log);
        await closeApps(mounted, options, log);
        log('info', 'apagado completo');
      })();
      return closing;
    },
  };
}
