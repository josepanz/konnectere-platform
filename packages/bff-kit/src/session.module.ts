import {
  type DynamicModule,
  Global,
  Inject,
  Module,
  Optional,
  type Provider,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT, SERVICE_AUTH_OPTIONS, SESSION_OPTIONS } from './constants.js';
import { type CookieSettings, cookieSettingsFromEnv } from './cookie-config.js';
import { type OriginPolicy, originPolicyFromEnv } from './origin-check.js';
import { CsrfGuard } from './csrf.guard.js';
import { JwtSessionStore, type JwtSessionOptions } from './jwt-session.store.js';
import { PermissionsGuard } from './permissions.guard.js';
import { ServiceAuthGuard, parseServiceApiKeys } from './service-auth.guard.js';
import { SessionGuard } from './session.guard.js';
import { type RedisLike, RedisSessionStore, SessionStore } from './session.store.js';

export type SessionStrategy = 'redis' | 'jwt';

export interface SessionModuleOptions {
  /** Estrategia de sesión; por defecto `redis`. */
  strategy?: SessionStrategy;
  /** (redis) URL de Redis (ej. `redis://localhost:6379`). Ignorada si se pasa `redis`. */
  redisUrl?: string;
  /** (redis) Cliente Redis ya creado (tests o configuración avanzada). */
  redis?: RedisLike;
  /** (redis) Prefijo de claves; por defecto `knx:sess:`. Debe coincidir con el de auth-bff. */
  keyPrefix?: string;
  /** (jwt) Claves de cifrado de la cookie. Deben ser las mismas en auth-bff y en los BFFs de dominio. */
  jwt?: JwtSessionOptions;
  /**
   * Cookies del ecosistema (`COOKIE_PREFIX`, `COOKIE_SECURE`, `COOKIE_DOMAIN`): definen los nombres que leen
   * `SessionGuard`, `CsrfGuard` y `ProxyModule`. Por defecto `knx` (`knx_sid`/`knx_csrf`). Deben coincidir con auth-bff.
   */
  cookies?: CookieSettings;
  /**
   * Orígenes aceptados en métodos no seguros (`CsrfGuard` y `ProxyModule`): `ALLOWED_ORIGINS` o el origen de
   * `APP_BASE_URL`, más el propio host. Por defecto solo el propio host.
   */
  origins?: OriginPolicy;
  /** Nombre de la cookie de sesión; por defecto `<cookies.prefix>_sid` (`knx_sid`). Gana sobre `cookies`. */
  cookieName?: string;
  /**
   * Si es `true`, `SessionGuard` llama a `store.touch` en cada request autenticado (refresca la
   * persistencia de la sesión en el store). Por defecto `false`: los BFFs de dominio sólo leen.
   */
  slidingTouch?: boolean;
  /** API keys M2M para `ServiceAuthGuard` (`id -> sha256 hex`); ver `parseServiceApiKeys`. */
  serviceKeys?: ReadonlyMap<string, string>;
}

function parseMaxBytes(raw: string): number {
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`SESSION_JWT_MAX_BYTES inválida: ${raw} (usar un entero positivo)`);
  }
  return value;
}

/**
 * Construye las opciones desde variables de entorno:
 * `SESSION_STRATEGY` (redis|jwt), `REDIS_URL`, `SESSION_JWT_KEYS` (`kid:base64,kid2:base64`),
 * `SESSION_JWT_ACTIVE_KID`, `SESSION_JWT_MAX_BYTES` (entero positivo; si no, falla al arrancar),
 * `SERVICE_API_KEYS` (`id:sha256hex[,id:sha256hex]`, opcional, para `ServiceAuthGuard`) y las cookies
 * (`COOKIE_PREFIX`, `COOKIE_SECURE`, `COOKIE_DOMAIN`; ver `cookieSettingsFromEnv`) y los orígenes (`ALLOWED_ORIGINS`,
 * `APP_BASE_URL`, `CSRF_ALLOW_SAME_SITE`; ver `originPolicyFromEnv`). Pasá el `env` aislado del host.
 */
export function sessionOptionsFromEnv(
  env: Record<string, string | undefined> = process.env,
): SessionModuleOptions {
  const strategy = (env.SESSION_STRATEGY ?? 'redis') as string;
  if (strategy !== 'redis' && strategy !== 'jwt') {
    throw new Error(`SESSION_STRATEGY inválida: ${strategy} (usar redis|jwt)`);
  }
  if (strategy === 'redis') {
    if (!env.REDIS_URL) throw new Error('SESSION_STRATEGY=redis requiere REDIS_URL');
    return {
      strategy,
      redisUrl: env.REDIS_URL,
      cookies: cookieSettingsFromEnv(env),
      origins: originPolicyFromEnv(env),
      ...serviceKeysFromEnv(env),
    };
  }
  const keys = (env.SESSION_JWT_KEYS ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const index = part.indexOf(':');
      if (index <= 0)
        throw new Error('SESSION_JWT_KEYS debe tener el formato kid:secret[,kid:secret]');
      return { kid: part.slice(0, index), secret: part.slice(index + 1) };
    });
  return {
    strategy,
    jwt: {
      keys,
      ...(env.SESSION_JWT_ACTIVE_KID ? { activeKid: env.SESSION_JWT_ACTIVE_KID } : {}),
      ...(env.SESSION_JWT_MAX_BYTES ? { maxBytes: parseMaxBytes(env.SESSION_JWT_MAX_BYTES) } : {}),
    },
    cookies: cookieSettingsFromEnv(env),
    origins: originPolicyFromEnv(env),
    ...serviceKeysFromEnv(env),
  };
}

function serviceKeysFromEnv(env: Record<string, string | undefined>): {
  serviceKeys?: ReadonlyMap<string, string>;
} {
  return env.SERVICE_API_KEYS ? { serviceKeys: parseServiceApiKeys(env.SERVICE_API_KEYS) } : {};
}

const GUARD_PROVIDERS = (options: SessionModuleOptions): Provider[] => [
  { provide: SERVICE_AUTH_OPTIONS, useValue: { keys: options.serviceKeys ?? new Map() } },
  SessionGuard,
  PermissionsGuard,
  CsrfGuard,
  ServiceAuthGuard,
];
const GUARD_EXPORTS = [
  SERVICE_AUTH_OPTIONS,
  SessionGuard,
  PermissionsGuard,
  CsrfGuard,
  ServiceAuthGuard,
];

@Global()
@Module({})
export class SessionModule implements OnApplicationShutdown {
  constructor(
    @Optional() @Inject(REDIS_CLIENT) private readonly redis?: RedisLike,
    @Optional() @Inject(SESSION_OPTIONS) private readonly options?: SessionModuleOptions,
  ) {}

  static forRoot(options: SessionModuleOptions): DynamicModule {
    const strategy = options.strategy ?? 'redis';
    if (strategy === 'jwt') {
      if (!options.jwt) throw new Error('SessionModule.forRoot (jwt) requiere `jwt.keys`');
      return {
        module: SessionModule,
        providers: [
          { provide: SESSION_OPTIONS, useValue: options },
          { provide: SessionStore, useClass: JwtSessionStore },
          ...GUARD_PROVIDERS(options),
        ],
        exports: [SESSION_OPTIONS, SessionStore, ...GUARD_EXPORTS],
      };
    }
    if (!options.redis && !options.redisUrl) {
      throw new Error('SessionModule.forRoot requiere `redisUrl` o `redis`');
    }
    return {
      module: SessionModule,
      providers: [
        { provide: SESSION_OPTIONS, useValue: options },
        {
          provide: REDIS_CLIENT,
          useFactory: (): RedisLike =>
            options.redis ?? new Redis(options.redisUrl as string, { lazyConnect: false }),
        },
        { provide: SessionStore, useClass: RedisSessionStore },
        ...GUARD_PROVIDERS(options),
      ],
      exports: [SESSION_OPTIONS, REDIS_CLIENT, SessionStore, ...GUARD_EXPORTS],
    };
  }

  /** Cierra el cliente Redis solo si lo creó el módulo: uno inyectado (`redis`, p. ej. compartido en allinone) es del llamador. */
  async onApplicationShutdown(): Promise<void> {
    if (this.options?.redis) return;
    const client = this.redis as { quit?: () => Promise<unknown> } | undefined;
    if (client instanceof Redis) await client.quit?.();
  }
}
