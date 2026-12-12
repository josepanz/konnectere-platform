import {
  type DynamicModule,
  Global,
  Inject,
  Module,
  Optional,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT, SESSION_OPTIONS } from './constants.js';
import { CsrfGuard } from './csrf.guard.js';
import { JwtSessionStore, type JwtSessionOptions } from './jwt-session.store.js';
import { PermissionsGuard } from './permissions.guard.js';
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
  /** Nombre de la cookie de sesión; por defecto `knx_sid`. */
  cookieName?: string;
}

/**
 * Construye las opciones desde variables de entorno:
 * `SESSION_STRATEGY` (redis|jwt), `REDIS_URL`, `SESSION_JWT_KEYS` (`kid:base64,kid2:base64`),
 * `SESSION_JWT_ACTIVE_KID`, `SESSION_JWT_MAX_BYTES`.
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
    return { strategy, redisUrl: env.REDIS_URL };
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
      ...(env.SESSION_JWT_MAX_BYTES ? { maxBytes: Number(env.SESSION_JWT_MAX_BYTES) } : {}),
    },
  };
}

@Global()
@Module({})
export class SessionModule implements OnApplicationShutdown {
  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis?: RedisLike) {}

  static forRoot(options: SessionModuleOptions): DynamicModule {
    const strategy = options.strategy ?? 'redis';
    if (strategy === 'jwt') {
      if (!options.jwt) throw new Error('SessionModule.forRoot (jwt) requiere `jwt.keys`');
      return {
        module: SessionModule,
        providers: [
          { provide: SESSION_OPTIONS, useValue: options },
          { provide: SessionStore, useClass: JwtSessionStore },
          SessionGuard,
          PermissionsGuard,
          CsrfGuard,
        ],
        exports: [SESSION_OPTIONS, SessionStore, SessionGuard, PermissionsGuard, CsrfGuard],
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
        SessionGuard,
        PermissionsGuard,
        CsrfGuard,
      ],
      exports: [
        SESSION_OPTIONS,
        REDIS_CLIENT,
        SessionStore,
        SessionGuard,
        PermissionsGuard,
        CsrfGuard,
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    const client = this.redis as { quit?: () => Promise<unknown> } | undefined;
    if (client instanceof Redis) await client.quit?.();
  }
}
