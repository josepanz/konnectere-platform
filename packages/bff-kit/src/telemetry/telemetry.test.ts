import * as api from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { TracerProvider } from '@opentelemetry/sdk-trace';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { contextOf, type AuditRequest } from '../audit/data-audit.interceptor.js';
import { traceOf } from '../proxy/http-util.js';
import { RequestIdMiddleware } from '../request-id.middleware.js';
import type { RequestLike } from '../types.js';
import {
  activeTelemetry,
  activeTraceContext,
  appModuleLoader,
  setTraceContextProvider,
  startTelemetry,
  telemetryConfigFromEnv,
  TelemetryModule,
  TelemetryService,
  traceLogFields,
  traceparentOf,
  useOtelApi,
  type ModuleLoader,
} from './index.js';

const TRACE = '0af7651916cd43dd8448eb211c80319c';
const SPAN = 'b7ad6b7169203331';

describe('telemetryConfigFromEnv', () => {
  it('apagado por defecto, con endpoint y nombre por defecto', () => {
    expect(telemetryConfigFromEnv({})).toEqual({
      enabled: false,
      endpoint: 'http://localhost:4318',
      serviceName: 'bff',
      serviceVersion: undefined,
    });
  });
  it('lee OTEL_ENABLED, endpoint (sin barra final), servicio y versión', () => {
    expect(
      telemetryConfigFromEnv({
        OTEL_ENABLED: 'true',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318/',
        OTEL_SERVICE_NAME: 'acme-orders-bff',
        OTEL_SERVICE_VERSION: '1.2.3',
      }),
    ).toEqual({
      enabled: true,
      endpoint: 'http://otel-collector:4318',
      serviceName: 'acme-orders-bff',
      serviceVersion: '1.2.3',
    });
  });
  it('el nombre cae a defaults.serviceName y después a APP_NAME', () => {
    expect(
      telemetryConfigFromEnv({ APP_NAME: 'acme' }, { serviceName: 'crm-bff' }).serviceName,
    ).toBe('crm-bff');
    expect(telemetryConfigFromEnv({ APP_NAME: 'acme' }).serviceName).toBe('acme');
  });
  it('rechaza un endpoint que no es http(s) solo si está encendido', () => {
    expect(() =>
      telemetryConfigFromEnv({ OTEL_ENABLED: '1', OTEL_EXPORTER_OTLP_ENDPOINT: 'file:///x' }),
    ).toThrow(/OTEL_EXPORTER_OTLP_ENDPOINT/);
    expect(telemetryConfigFromEnv({ OTEL_EXPORTER_OTLP_ENDPOINT: 'file:///x' }).enabled).toBe(
      false,
    );
  });
});

describe('contexto de traza activo', () => {
  afterEach(() => setTraceContextProvider(undefined));

  it('sin proveedor no hay contexto y los campos de log quedan vacíos', () => {
    expect(activeTraceContext()).toBeUndefined();
    expect(traceLogFields()).toEqual({});
  });
  it('descarta ids inválidos y proveedores que fallan', () => {
    setTraceContextProvider(() => ({ traceId: '0'.repeat(32), spanId: SPAN, traceFlags: 1 }));
    expect(activeTraceContext()).toBeUndefined();
    setTraceContextProvider(() => {
      throw new Error('boom');
    });
    expect(activeTraceContext()).toBeUndefined();
  });
  it('traceparent W3C y campos de log del span activo', () => {
    setTraceContextProvider(() => ({ traceId: TRACE, spanId: SPAN, traceFlags: 1 }));
    expect(traceparentOf(activeTraceContext()!)).toBe(`00-${TRACE}-${SPAN}-01`);
    expect(traceLogFields()).toEqual({ traceId: TRACE, spanId: SPAN });
  });
});

function fakeOtel() {
  const created: { sdk?: Record<string, unknown>; exporter?: Record<string, unknown> } = {};
  const shutdown = vi.fn(async () => {});
  const start = vi.fn();
  class NodeSDK {
    constructor(options: Record<string, unknown>) {
      created.sdk = options;
    }
    start = start;
    shutdown = shutdown;
  }
  class OTLPTraceExporter {
    constructor(options: Record<string, unknown>) {
      created.exporter = options;
    }
  }
  const instrumentation = (name: string) =>
    class {
      constructor(readonly settings?: Record<string, unknown>) {}
      readonly kind = name;
    };
  const modules: Record<string, Record<string, unknown>> = {
    '@opentelemetry/api': api as unknown as Record<string, unknown>,
    '@opentelemetry/sdk-node': { NodeSDK },
    '@opentelemetry/exporter-trace-otlp-http': { default: { OTLPTraceExporter } },
    '@opentelemetry/instrumentation-http': { HttpInstrumentation: instrumentation('http') },
    '@opentelemetry/instrumentation-pg': { PgInstrumentation: instrumentation('pg') },
  };
  const load: ModuleLoader = async (specifier) => {
    const mod = modules[specifier];
    if (!mod) throw new Error(`Cannot find module ${specifier}`);
    return mod;
  };
  return { load, created, start, shutdown };
}

const ON = telemetryConfigFromEnv({
  OTEL_ENABLED: 'true',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318',
  OTEL_SERVICE_NAME: 'acme-bff',
});

describe('startTelemetry', () => {
  afterEach(async () => {
    const handle = await activeTelemetry()?.catch(() => undefined);
    await handle?.shutdown();
  });

  it('apagado: no carga nada', () => {
    const load = vi.fn<ModuleLoader>();
    expect(startTelemetry(telemetryConfigFromEnv({}), { load })).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it('arranca NodeSDK con exporter OTLP/HTTP y las instrumentaciones instaladas', async () => {
    const otel = fakeOtel();
    const handle = await startTelemetry(ON, { load: otel.load })!;
    expect(otel.start).toHaveBeenCalledOnce();
    expect(otel.created.sdk?.serviceName).toBe('acme-bff');
    expect(otel.created.exporter).toEqual({ url: 'http://otel-collector:4318/v1/traces' });
    expect(handle.instrumentations).toEqual([
      '@opentelemetry/instrumentation-http',
      '@opentelemetry/instrumentation-pg',
    ]);
    expect(handle.missing).toContain('@prisma/instrumentation');
    const [http] = otel.created.sdk?.instrumentations as Array<{
      settings: { ignoreIncomingRequestHook: (r: { url?: string }) => boolean };
    }>;
    expect(http!.settings.ignoreIncomingRequestHook({ url: '/api/crm/v1/health' })).toBe(true);
    expect(http!.settings.ignoreIncomingRequestHook({ url: '/api/crm/v1/orders' })).toBe(false);
  });

  it('es idempotente y apaga el SDK cuando se libera el último usuario', async () => {
    const otel = fakeOtel();
    const first = startTelemetry(ON, { load: otel.load });
    expect(startTelemetry(ON, { load: otel.load })).toBe(first);
    const handle = await first!;
    handle.acquire();
    handle.acquire();
    await handle.release();
    expect(otel.shutdown).not.toHaveBeenCalled();
    await handle.release();
    expect(otel.shutdown).toHaveBeenCalledOnce();
    expect(activeTelemetry()).toBeUndefined();
  });

  it('sin los paquetes requeridos falla con un mensaje claro y permite reintentar', async () => {
    const load: ModuleLoader = async (s) => {
      throw new Error(`Cannot find module ${s}`);
    };
    await expect(startTelemetry(ON, { load })!).rejects.toThrow(/@opentelemetry\/sdk-node/);
    await Promise.resolve();
    expect(activeTelemetry()).toBeUndefined();
  });

  it('appModuleLoader resuelve paquetes instalados desde la raíz indicada', async () => {
    const mod = await appModuleLoader(process.cwd())('@opentelemetry/api');
    expect(typeof (mod.trace ?? (mod.default as Record<string, unknown>).trace)).toBe('object');
  });
});

describe('TelemetryService / TelemetryModule', () => {
  afterEach(async () => {
    const handle = await activeTelemetry()?.catch(() => undefined);
    await handle?.shutdown();
  });

  it('forRoot expone TelemetryService como módulo global', () => {
    const mod = TelemetryModule.forRoot({ serviceName: 'crm-bff' });
    expect(mod.global).toBe(true);
    expect(mod.exports).toContain(TelemetryService);
  });

  it('apagado: no arranca nada ni rompe el apagado', async () => {
    const otel = fakeOtel();
    const service = new TelemetryService({ env: {}, load: otel.load });
    await service.onModuleInit();
    await service.onApplicationShutdown();
    expect(service.enabled).toBe(false);
    expect(otel.start).not.toHaveBeenCalled();
  });

  it('encendido: arranca (o reutiliza) el SDK y lo apaga con la app', async () => {
    const otel = fakeOtel();
    const service = new TelemetryService({
      env: { OTEL_ENABLED: 'true' },
      serviceName: 'crm-bff',
      load: otel.load,
    });
    await service.onModuleInit();
    expect(service.config.serviceName).toBe('crm-bff');
    expect(otel.start).toHaveBeenCalledOnce();
    const again = new TelemetryService({ env: { OTEL_ENABLED: 'true' }, load: otel.load });
    await again.onModuleInit();
    expect(otel.start).toHaveBeenCalledOnce();
    await service.onApplicationShutdown();
    expect(otel.shutdown).not.toHaveBeenCalled();
    await again.onApplicationShutdown();
    expect(otel.shutdown).toHaveBeenCalledOnce();
  });
});

describe('con un span activo de OpenTelemetry', () => {
  const provider = new TracerProvider();
  const contextManager = new AsyncLocalStorageContextManager();

  beforeAll(() => {
    contextManager.enable();
    api.context.setGlobalContextManager(contextManager);
    api.trace.setGlobalTracerProvider(provider);
    useOtelApi(api);
  });
  afterAll(async () => {
    setTraceContextProvider(undefined);
    api.trace.disable();
    api.context.disable();
    await provider.shutdown();
  });

  const inSpan = <T>(fn: (traceId: string, spanId: string) => T): T =>
    api.trace.getTracer('test').startActiveSpan('request', (span) => {
      try {
        const ctx = span.spanContext();
        return fn(ctx.traceId, ctx.spanId);
      } finally {
        span.end();
      }
    });

  it('X-Request-Id, request.traceId y la auditoría usan el traceId del span', () => {
    inSpan((traceId) => {
      const request: RequestLike = { method: 'POST', headers: {} };
      const headers: Record<string, string> = {};
      new RequestIdMiddleware().use(request, { setHeader: (k, v) => (headers[k] = v) }, () => {});
      expect(request.requestId).toBe(traceId);
      expect(request.traceId).toBe(traceId);
      expect(headers['X-Request-Id']).toBe(traceId);
      expect(contextOf(request as AuditRequest).traceId).toBe(traceId);
    });
  });

  it('un X-Request-Id válido del cliente se respeta, pero la auditoría correlaciona por traceId', () => {
    inSpan((traceId) => {
      const request: RequestLike = { method: 'POST', headers: { 'x-request-id': 'client-id-123' } };
      new RequestIdMiddleware().use(request, {}, () => {});
      expect(request.requestId).toBe('client-id-123');
      expect(contextOf(request as AuditRequest).traceId).toBe(traceId);
    });
  });

  it('el ProxyModule propaga traceparent desde el span activo (y el traceId de la aserción)', () => {
    inSpan((traceId, spanId) => {
      const trace = traceOf({ traceparent: `00-${'1'.repeat(32)}-${'2'.repeat(16)}-01` });
      expect(trace.traceId).toBe(traceId);
      expect(trace.requestId).toBe(traceId);
      expect(trace.traceparent).toBe(`00-${traceId}-${spanId}-01`);
    });
  });

  it('fuera de un span todo sigue como sin OTel', () => {
    const request: RequestLike = { method: 'GET', headers: {} };
    new RequestIdMiddleware().use(request, {}, () => {});
    expect(request.traceId).toBeUndefined();
    expect(contextOf(request as AuditRequest).traceId).toBe(request.requestId);
    const trace = traceOf({ traceparent: `00-${'1'.repeat(32)}-${'2'.repeat(16)}-01` });
    expect(trace.traceId).toBe('1'.repeat(32));
  });
});
