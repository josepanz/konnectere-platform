/**
 * Contexto de traza activo, desacoplado de OpenTelemetry: el resto de bff-kit (X-Request-Id, auditoría,
 * ProxyModule) pregunta acá por el span activo sin importar `@opentelemetry/api`. Sin OTel encendido no
 * hay proveedor y todo sigue como antes (ids propios).
 */
export interface ActiveTraceContext {
  /** 32 hex. */
  traceId: string;
  /** 16 hex. */
  spanId: string;
  /** Flags W3C (0x01 = muestreado). */
  traceFlags: number;
}

export type TraceContextProvider = () => ActiveTraceContext | undefined;

// En globalThis para que dos copias del paquete (p. ej. el proceso allinone) compartan el proveedor.
const KEY = Symbol.for('knx.bff-kit.trace-context-provider');
type Holder = { [KEY]?: TraceContextProvider | undefined };

const TRACE_ID = /^(?!0{32}$)[0-9a-f]{32}$/;
const SPAN_ID = /^(?!0{16}$)[0-9a-f]{16}$/;

/** Registra (o quita, con `undefined`) el proveedor del span activo. Lo usa `TelemetryModule`. */
export function setTraceContextProvider(provider: TraceContextProvider | undefined): void {
  (globalThis as Holder)[KEY] = provider;
}

/** Span activo válido, o `undefined` si OTel está apagado o no hay span. */
export function activeTraceContext(): ActiveTraceContext | undefined {
  const provider = (globalThis as Holder)[KEY];
  if (!provider) return undefined;
  let ctx: ActiveTraceContext | undefined;
  try {
    ctx = provider();
  } catch {
    return undefined;
  }
  if (!ctx || !TRACE_ID.test(ctx.traceId) || !SPAN_ID.test(ctx.spanId)) return undefined;
  return ctx;
}

/** `traceparent` W3C del span activo (para propagar a mano cuando no hay instrumentación). */
export function traceparentOf(ctx: ActiveTraceContext): string {
  return `00-${ctx.traceId}-${ctx.spanId}-${(ctx.traceFlags & 0xff).toString(16).padStart(2, '0')}`;
}

/** Campos para el `mixin` de pino (o cualquier logger): `{ traceId, spanId }` o `{}` sin span. */
export function traceLogFields(): { traceId?: string; spanId?: string } {
  const ctx = activeTraceContext();
  return ctx ? { traceId: ctx.traceId, spanId: ctx.spanId } : {};
}
