/**
 * Configuración de OpenTelemetry desde variables de entorno. Apagado por defecto.
 * El muestreo y demás variables estándar (`OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG`,
 * `OTEL_RESOURCE_ATTRIBUTES`, ...) las lee el SDK de OpenTelemetry directamente.
 */
export interface TelemetryConfig {
  enabled: boolean;
  /** Base OTLP/HTTP (p. ej. `http://otel-collector:4318`); las trazas van a `<base>/v1/traces`. */
  endpoint: string;
  serviceName: string;
  serviceVersion?: string | undefined;
}

const TRUE = new Set(['1', 'true', 'yes', 'on']);
export const DEFAULT_OTLP_ENDPOINT = 'http://localhost:4318';

function trimmed(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

export function telemetryConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
  defaults: { serviceName?: string; serviceVersion?: string } = {},
): TelemetryConfig {
  const enabled = TRUE.has((env.OTEL_ENABLED ?? '').trim().toLowerCase());
  let endpoint = trimmed(env.OTEL_EXPORTER_OTLP_ENDPOINT) ?? DEFAULT_OTLP_ENDPOINT;
  while (endpoint.endsWith('/')) endpoint = endpoint.slice(0, -1);
  if (enabled && !/^https?:\/\//i.test(endpoint))
    throw new Error('OTEL_EXPORTER_OTLP_ENDPOINT debe ser una URL http(s)');
  const serviceName =
    trimmed(env.OTEL_SERVICE_NAME) ?? defaults.serviceName ?? trimmed(env.APP_NAME) ?? 'bff';
  return {
    enabled,
    endpoint,
    serviceName,
    serviceVersion: trimmed(env.OTEL_SERVICE_VERSION) ?? defaults.serviceVersion,
  };
}
