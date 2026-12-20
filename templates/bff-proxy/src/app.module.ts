import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import {
  ProblemDetailsFilter,
  ProxyModule,
  type ProxyModuleOptions,
  type RedisLike,
  SessionModule,
  type SessionModuleOptions,
  TelemetryModule,
  proxyOptionsFromEnv,
  sessionOptionsFromEnv,
} from '@konnectere/bff-kit';
import { GLOBAL_PREFIX } from './constants.js';
import { HealthController } from './health.controller.js';

export interface AppModuleOptions {
  /** Sesión (Redis o JWT); por defecto desde `SESSION_*`/`REDIS_URL`. */
  session?: SessionModuleOptions;
  /** Proxy; por defecto desde `PROXY_*`/`M2M_*`. */
  proxy?: ProxyModuleOptions;
  /** Prefijo global donde se monta el proxy; por defecto `/api/<modulo>/v1`. */
  prefix?: string;
  /** Variables de entorno propias (host allinone); por defecto `process.env`. */
  env?: Record<string, string | undefined>;
  /** Cliente Redis compartido (host allinone); si falta se crea desde `REDIS_URL`. */
  redis?: RedisLike;
}

@Module({})
export class AppModule {
  static forRoot(options: AppModuleOptions = {}): DynamicModule {
    const env = options.env ?? process.env;
    const proxy = options.proxy ?? proxyOptionsFromEnv(env);
    const session = options.session ?? sessionOptionsFromEnv(env);
    return {
      module: AppModule,
      imports: [
        // OpenTelemetry: apagado salvo OTEL_ENABLED=true (ver docs/guide/observabilidad.md de platform).
        TelemetryModule.forRoot({ env, serviceName: '{{REPO_NAME}}' }),
        SessionModule.forRoot(options.redis ? { ...session, redis: options.redis } : session),
        ProxyModule.forRoot({ mountPath: `/${options.prefix ?? GLOBAL_PREFIX}`, module: '{{MODULE}}', ...proxy }),
      ],
      controllers: [HealthController],
      providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
    };
  }
}
