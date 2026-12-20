import {
  type DynamicModule,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { telemetryConfigFromEnv, type TelemetryConfig } from './config.js';
import { activeTelemetry, startTelemetry, type ModuleLoader, type TelemetryHandle } from './sdk.js';
import { activeTraceContext } from './trace-context.js';

export const TELEMETRY_OPTIONS = Symbol('TELEMETRY_OPTIONS');

export interface TelemetryModuleOptions {
  /** Config explícita; si falta se lee de `env` (default `process.env`). */
  config?: TelemetryConfig;
  env?: Record<string, string | undefined>;
  /** Nombre por defecto si no hay `OTEL_SERVICE_NAME` (p. ej. el nombre del BFF). */
  serviceName?: string;
  serviceVersion?: string;
  /** Inyectable para tests. */
  load?: ModuleLoader;
}

/** Estado de OpenTelemetry en el BFF. Sin `OTEL_ENABLED=true` no hace nada. */
@Injectable()
export class TelemetryService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Telemetry');
  readonly config: TelemetryConfig;
  private handle: TelemetryHandle | undefined;

  constructor(@Inject(TELEMETRY_OPTIONS) private readonly options: TelemetryModuleOptions) {
    this.config =
      options.config ??
      telemetryConfigFromEnv(options.env, {
        ...(options.serviceName ? { serviceName: options.serviceName } : {}),
        ...(options.serviceVersion ? { serviceVersion: options.serviceVersion } : {}),
      });
  }

  get enabled(): boolean {
    return this.config.enabled;
  }

  /** traceId del span activo (o `undefined` sin OTel / fuera de un request). */
  currentTraceId(): string | undefined {
    return activeTraceContext()?.traceId;
  }

  async onModuleInit(): Promise<void> {
    if (!this.config.enabled) return;
    const preloaded = activeTelemetry();
    const pending =
      preloaded ??
      startTelemetry(this.config, {
        ...(this.options.load ? { load: this.options.load } : {}),
        warn: (m) => this.logger.warn(m),
      });
    if (!pending) return;
    this.handle = await pending;
    this.handle.acquire();
    if (!preloaded)
      this.logger.warn(
        'OpenTelemetry arrancó dentro de la app: para trazar HTTP/Express en ESM usar ' +
          '`node --import @josepanz/konnectere-bff-kit/telemetry/register`',
      );
    this.logger.log(
      `OpenTelemetry activo (${this.config.serviceName} -> ${this.config.endpoint}); ` +
        `instrumentaciones: ${this.handle.instrumentations.join(', ') || 'ninguna'}`,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    const handle = this.handle;
    this.handle = undefined;
    await handle?.release();
  }
}

/**
 * OpenTelemetry opcional para BFFs: `TelemetryModule.forRoot({ serviceName: 'crm-bff' })`.
 * Con `OTEL_ENABLED=true` traza HTTP entrante/saliente (fetch/undici, http), Express, Nest, pg, ioredis y
 * Prisma (si las instrumentaciones están instaladas), propaga `traceparent` y hace que `X-Request-Id`,
 * la auditoría y la aserción del actor del ProxyModule usen el traceId del span activo.
 */
@Module({})
export class TelemetryModule {
  static forRoot(options: TelemetryModuleOptions = {}): DynamicModule {
    return {
      module: TelemetryModule,
      global: true,
      providers: [{ provide: TELEMETRY_OPTIONS, useValue: options }, TelemetryService],
      exports: [TelemetryService],
    };
  }
}
