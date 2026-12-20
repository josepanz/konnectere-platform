import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTraceContextProvider, type ActiveTraceContext } from './trace-context.js';
import type { TelemetryConfig } from './config.js';

/**
 * Arranque del SDK de OpenTelemetry con imports dinámicos. bff-kit NO depende de OpenTelemetry: la app
 * que lo enciende instala los paquetes (ver docs/guide/observabilidad.md) y acá se resuelven desde la
 * raíz de la app, así quien no lo usa no instala ni carga nada.
 */
export type ModuleLoader = (specifier: string) => Promise<Record<string, unknown>>;

/** Loader que resuelve los paquetes desde `root` (default: `process.cwd()`, la raíz de la app). */
export function appModuleLoader(root: string = process.cwd()): ModuleLoader {
  const requireFromApp = createRequire(join(root, 'package.json'));
  return async (specifier) => {
    let target = specifier;
    try {
      target = pathToFileURL(requireFromApp.resolve(specifier)).href;
    } catch {
      // Sin resolución desde la app: probar desde bff-kit (workspaces, hoisting).
    }
    return (await import(target)) as Record<string, unknown>;
  };
}

/** Requeridos cuando `OTEL_ENABLED=true`. */
export const REQUIRED_OTEL_PACKAGES = [
  '@opentelemetry/api',
  '@opentelemetry/sdk-node',
  '@opentelemetry/exporter-trace-otlp-http',
] as const;

/** Instrumentaciones que se activan si el paquete está instalado (paquete, clase exportada). */
export const OPTIONAL_INSTRUMENTATIONS: ReadonlyArray<readonly [string, string]> = [
  ['@opentelemetry/instrumentation-http', 'HttpInstrumentation'],
  ['@opentelemetry/instrumentation-express', 'ExpressInstrumentation'],
  ['@opentelemetry/instrumentation-nestjs-core', 'NestInstrumentation'],
  ['@opentelemetry/instrumentation-undici', 'UndiciInstrumentation'],
  ['@opentelemetry/instrumentation-pg', 'PgInstrumentation'],
  ['@opentelemetry/instrumentation-ioredis', 'IORedisInstrumentation'],
  ['@prisma/instrumentation', 'PrismaInstrumentation'],
];

/** Rutas de salud que no generan spans entrantes (ruido). */
const IGNORED_INCOMING = /\/(?:health|ready|live)(?:[/?]|$)/;

export interface TelemetryHandle {
  readonly config: TelemetryConfig;
  /** Paquetes de instrumentación activos. */
  readonly instrumentations: readonly string[];
  /** Instrumentaciones opcionales no instaladas (informativo). */
  readonly missing: readonly string[];
  /** Suma un usuario del SDK (cada `TelemetryModule`); `release` lo apaga cuando no queda ninguno. */
  acquire(): void;
  release(): Promise<void>;
  /** Apaga el SDK ya (exporta lo pendiente). */
  shutdown(): Promise<void>;
}

export interface StartTelemetryOptions {
  load?: ModuleLoader;
  /** Instrumentaciones extra ya construidas (p. ej. de librerías propias). */
  extraInstrumentations?: unknown[];
  warn?: (message: string) => void;
}

interface SpanContextLike {
  traceId: string;
  spanId: string;
  traceFlags: number;
}
interface OtelApi {
  trace: { getActiveSpan(): { spanContext(): SpanContextLike } | undefined };
  isSpanContextValid(ctx: SpanContextLike): boolean;
}
interface SdkLike {
  start(): void;
  shutdown(): Promise<void>;
}
type Ctor = new (options?: Record<string, unknown>) => unknown;

const KEY = Symbol.for('knx.bff-kit.telemetry');
type Holder = { [KEY]?: Promise<TelemetryHandle> | undefined };

/** El SDK ya arrancado en este proceso (por `register` o por `TelemetryModule`), si lo hay. */
export function activeTelemetry(): Promise<TelemetryHandle> | undefined {
  return (globalThis as Holder)[KEY];
}

function ctorOf(mod: Record<string, unknown>, name: string): Ctor | undefined {
  const named = mod[name];
  if (typeof named === 'function') return named as Ctor;
  const fallback = mod.default as Record<string, unknown> | undefined;
  const inDefault = fallback?.[name];
  return typeof inDefault === 'function' ? (inDefault as Ctor) : undefined;
}

async function required(load: ModuleLoader, specifier: string): Promise<Record<string, unknown>> {
  try {
    return await load(specifier);
  } catch {
    throw new Error(
      `OTEL_ENABLED=true requiere ${REQUIRED_OTEL_PACKAGES.join(', ')} instalados (falta ${specifier})`,
    );
  }
}

/** Registra el proveedor del span activo a partir de `@opentelemetry/api`. */
export function useOtelApi(api: OtelApi): void {
  setTraceContextProvider((): ActiveTraceContext | undefined => {
    const ctx = api.trace.getActiveSpan()?.spanContext();
    if (!ctx || !api.isSpanContextValid(ctx)) return undefined;
    return { traceId: ctx.traceId, spanId: ctx.spanId, traceFlags: ctx.traceFlags };
  });
}

async function boot(
  config: TelemetryConfig,
  options: StartTelemetryOptions,
): Promise<TelemetryHandle> {
  const load = options.load ?? appModuleLoader();
  const api = (await required(load, '@opentelemetry/api')) as unknown as OtelApi;
  const sdkMod = await required(load, '@opentelemetry/sdk-node');
  const exporterMod = await required(load, '@opentelemetry/exporter-trace-otlp-http');
  const NodeSDK = ctorOf(sdkMod, 'NodeSDK');
  const Exporter = ctorOf(exporterMod, 'OTLPTraceExporter');
  if (!NodeSDK || !Exporter) throw new Error('versión de @opentelemetry/sdk-node no soportada');

  const instrumentations: unknown[] = [...(options.extraInstrumentations ?? [])];
  const active: string[] = [];
  const missing: string[] = [];
  for (const [specifier, name] of OPTIONAL_INSTRUMENTATIONS) {
    let mod: Record<string, unknown>;
    try {
      mod = await load(specifier);
    } catch {
      missing.push(specifier);
      continue;
    }
    const Instrumentation = ctorOf(mod, name);
    if (!Instrumentation) {
      missing.push(specifier);
      continue;
    }
    const settings =
      specifier === '@opentelemetry/instrumentation-http'
        ? {
            ignoreIncomingRequestHook: (req: { url?: string }) =>
              IGNORED_INCOMING.test(req.url ?? ''),
          }
        : undefined;
    instrumentations.push(new Instrumentation(settings));
    active.push(specifier);
  }

  const sdk = new NodeSDK({
    serviceName: config.serviceName,
    traceExporter: new Exporter({ url: `${config.endpoint}/v1/traces` }),
    instrumentations,
  }) as SdkLike;
  sdk.start();
  useOtelApi(api);

  let users = 0;
  let stopped: Promise<void> | undefined;
  const shutdown = (): Promise<void> => {
    stopped ??= (async () => {
      setTraceContextProvider(undefined);
      (globalThis as Holder)[KEY] = undefined;
      try {
        await sdk.shutdown();
      } catch (error) {
        options.warn?.(
          `OpenTelemetry: error al apagar el SDK: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    })();
    return stopped;
  };
  return {
    config,
    instrumentations: active,
    missing,
    acquire: () => {
      users += 1;
    },
    release: async () => {
      users = Math.max(0, users - 1);
      if (users === 0) await shutdown();
    },
    shutdown,
  };
}

/**
 * Arranca el SDK una sola vez por proceso (idempotente: devuelve el mismo handle). `undefined` si
 * `config.enabled` es falso. Para instrumentar módulos ESM conviene arrancarlo antes de importar la app
 * (`node --import @josepanz/konnectere-bff-kit/telemetry/register dist/main.js`).
 */
export function startTelemetry(
  config: TelemetryConfig,
  options: StartTelemetryOptions = {},
): Promise<TelemetryHandle> | undefined {
  if (!config.enabled) return undefined;
  const holder = globalThis as Holder;
  const existing = holder[KEY];
  if (existing) return existing;
  const started = boot(config, options);
  holder[KEY] = started;
  started.catch(() => {
    if (holder[KEY] === started) holder[KEY] = undefined;
  });
  return started;
}
