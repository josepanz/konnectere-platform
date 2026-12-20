/**
 * Arranque temprano de OpenTelemetry, antes de importar la app (necesario para instrumentar ESM):
 *
 *   node --import @josepanz/konnectere-bff-kit/telemetry/register dist/main.js
 *
 * Sin `OTEL_ENABLED=true` no carga nada. El `TelemetryModule` de la app reutiliza este SDK y lo apaga.
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { telemetryConfigFromEnv } from './config.js';
import { startTelemetry } from './sdk.js';

const config = telemetryConfigFromEnv();
if (config.enabled) {
  try {
    // Hook de import-in-the-middle para parchear módulos ESM (http, express, pg, ioredis, ...).
    register('@opentelemetry/instrumentation/hook.mjs', pathToFileURL(`${process.cwd()}/`));
  } catch {
    // Sin el hook igual se trazan los módulos CommonJS y fetch (undici, por diagnostics_channel).
  }
  await startTelemetry(config, { warn: (m) => console.warn(m) });
}
