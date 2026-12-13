import {
  type DynamicModule,
  Global,
  Logger,
  Module,
  type InjectionToken,
  type Provider,
  type Type,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditEventDispatcher, NoopAuditEventSink, OutboxAuditEventSink } from './audit-events.js';
import { type DataAuditConfig, dataAuditConfigFromEnv } from './config.js';
import { DataAuditController } from './data-audit.controller.js';
import { DataAuditInterceptor } from './data-audit.interceptor.js';
import { DataAuditRelay } from './data-audit.relay.js';
import { DataAuditService } from './data-audit.service.js';
import {
  AUDIT_EVENT_SINK,
  DATA_AUDIT_CLIENT,
  DATA_AUDIT_CONFIG,
  type TransactionalClient,
} from './types.js';

export interface DataAuditModuleOptions {
  /** Configuración; por defecto `dataAuditConfigFromEnv()`. */
  config?: DataAuditConfig;
  /** Cliente (p. ej. `PrismaClient`)... */
  client?: TransactionalClient;
  /** ...o el token de un provider existente (p. ej. `PrismaService`). Uno de los dos es obligatorio. */
  clientToken?: InjectionToken;
  /** Módulos que exportan `clientToken`. */
  imports?: Array<Type<unknown> | DynamicModule>;
  /** Monta `/internal/data-audit/*`. Default `true` si la auditoría está activa. */
  endpoints?: boolean;
}

/**
 * Auditoría de datos: contexto por request, endpoints internos, relay y eventos. Todo es opcional y
 * se activa por configuración (`DATA_AUDIT_ENABLED`, `DATA_AUDIT_RELAY_*`, `AUDIT_EVENTS_*`):
 * con la auditoría desactivada no se registra interceptor, relay ni endpoints. Requiere
 * `SessionModule` (para `ServiceAuthGuard`) si se montan los endpoints.
 */
@Global()
@Module({})
export class DataAuditModule {
  static forRoot(options: DataAuditModuleOptions): DynamicModule {
    if (!options.client && !options.clientToken) {
      throw new Error('DataAuditModule.forRoot requiere `client` o `clientToken`');
    }
    const config = options.config ?? dataAuditConfigFromEnv();
    for (const warning of config.warnings) new Logger(DataAuditModule.name).warn(warning);

    const providers: Provider[] = [
      { provide: DATA_AUDIT_CONFIG, useValue: config },
      options.clientToken
        ? { provide: DATA_AUDIT_CLIENT, useExisting: options.clientToken }
        : { provide: DATA_AUDIT_CLIENT, useValue: options.client },
      DataAuditService,
      config.events.enabled
        ? { provide: AUDIT_EVENT_SINK, useClass: OutboxAuditEventSink }
        : { provide: AUDIT_EVENT_SINK, useClass: NoopAuditEventSink },
    ];
    if (config.enabled)
      providers.push({ provide: APP_INTERCEPTOR, useClass: DataAuditInterceptor });
    if (config.relay.enabled) providers.push(DataAuditRelay);
    if (config.events.enabled) providers.push(AuditEventDispatcher);

    return {
      module: DataAuditModule,
      imports: options.imports ?? [],
      providers,
      controllers: config.enabled && options.endpoints !== false ? [DataAuditController] : [],
      exports: [DATA_AUDIT_CONFIG, DataAuditService, AUDIT_EVENT_SINK],
    };
  }
}
