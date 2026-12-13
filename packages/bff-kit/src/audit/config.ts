// Configuración de la auditoría por variables de entorno. Todo es opcional: sin variables, el
// kit no hace nada que dependa de otros servicios y nunca impide arrancar.
export interface DataAuditConfig {
  /** `DATA_AUDIT_ENABLED`. Default: `true` fuera de producción, `false` en producción. */
  enabled: boolean;
  /** Id de este servicio como fuente (`AUDIT_SOURCE_ID`, p. ej. `crm-bff`). */
  source: string;
  relay: {
    /** Efectivo: `DATA_AUDIT_RELAY_ENABLED` y `DATA_AUDIT_RELAY_URL` presentes y la auditoría activa. */
    enabled: boolean;
    url?: string | undefined;
    apiKey?: string | undefined;
    intervalMs: number;
    batchSize: number;
    timeoutMs: number;
  };
  events: {
    /** Efectivo: `AUDIT_EVENTS_ENABLED` y `AUDIT_EVENTS_INGEST_URL` presentes. */
    enabled: boolean;
    url?: string | undefined;
    apiKey?: string | undefined;
    timeoutMs: number;
    /** Cada cuánto despacha el outbox (`AUDIT_EVENTS_INTERVAL_MS`). */
    intervalMs: number;
    /** Intentos antes de marcar un evento como `dead` (`AUDIT_EVENTS_MAX_ATTEMPTS`). */
    maxAttempts: number;
  };
  /** Avisos de configuración incompleta (se loguean; no impiden arrancar). */
  warnings: string[];
}

type Env = Record<string, string | undefined>;

const TRUE = new Set(['true', '1', 'yes', 'on']);
const FALSE = new Set(['false', '0', 'no', 'off']);

function flag(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === '') return fallback;
  if (TRUE.has(raw)) return true;
  if (FALSE.has(raw)) return false;
  throw new Error(`${name} inválida: ${raw} (usar true|false)`);
}

function positiveInt(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} inválida: ${raw}`);
  return value;
}

function text(env: Env, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw ? raw : undefined;
}

export function dataAuditConfigFromEnv(env: Env = process.env): DataAuditConfig {
  const warnings: string[] = [];
  const enabled = flag(env, 'DATA_AUDIT_ENABLED', env.NODE_ENV !== 'production');
  const relayUrl = text(env, 'DATA_AUDIT_RELAY_URL');
  const relayWanted = flag(env, 'DATA_AUDIT_RELAY_ENABLED', false);
  const eventsUrl = text(env, 'AUDIT_EVENTS_INGEST_URL');
  const eventsWanted = flag(env, 'AUDIT_EVENTS_ENABLED', false);
  if (relayWanted && !relayUrl)
    warnings.push('DATA_AUDIT_RELAY_ENABLED sin DATA_AUDIT_RELAY_URL: relay desactivado');
  if (relayWanted && !enabled)
    warnings.push('DATA_AUDIT_RELAY_ENABLED con DATA_AUDIT_ENABLED=false: relay desactivado');
  if (eventsWanted && !eventsUrl)
    warnings.push('AUDIT_EVENTS_ENABLED sin AUDIT_EVENTS_INGEST_URL: eventos desactivados');
  return {
    enabled,
    source: text(env, 'AUDIT_SOURCE_ID') ?? text(env, 'SERVICE_NAME') ?? 'bff',
    relay: {
      enabled: relayWanted && enabled && relayUrl !== undefined,
      url: relayUrl,
      apiKey: text(env, 'DATA_AUDIT_RELAY_API_KEY'),
      intervalMs: positiveInt(env, 'DATA_AUDIT_RELAY_INTERVAL_MS', 5000),
      batchSize: positiveInt(env, 'DATA_AUDIT_RELAY_BATCH_SIZE', 200),
      timeoutMs: positiveInt(env, 'DATA_AUDIT_RELAY_TIMEOUT_MS', 5000),
    },
    events: {
      enabled: eventsWanted && eventsUrl !== undefined,
      url: eventsUrl,
      apiKey: text(env, 'AUDIT_EVENTS_API_KEY'),
      timeoutMs: positiveInt(env, 'AUDIT_EVENTS_TIMEOUT_MS', 3000),
      intervalMs: positiveInt(env, 'AUDIT_EVENTS_INTERVAL_MS', 5000),
      maxAttempts: positiveInt(env, 'AUDIT_EVENTS_MAX_ATTEMPTS', 10),
    },
    warnings,
  };
}
