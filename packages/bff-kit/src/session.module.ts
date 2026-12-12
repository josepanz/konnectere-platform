import {
  type DynamicModule,
  Global,
  Inject,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import { REDIS_CLIENT, SESSION_OPTIONS } from './constants.js';
import { CsrfGuard } from './csrf.guard.js';
import { PermissionsGuard } from './permissions.guard.js';
import { SessionGuard } from './session.guard.js';
import { type RedisLike, SessionStore } from './session.store.js';

export interface SessionModuleOptions {
  /** URL de Redis (ej. `redis://localhost:6379`). Ignorada si se pasa `redis`. */
  redisUrl?: string;
  /** Cliente Redis ya creado (tests o configuración avanzada). */
  redis?: RedisLike;
  /** Prefijo de claves; por defecto `knx:sess:`. Debe coincidir con el de auth-bff. */
  keyPrefix?: string;
  /** Nombre de la cookie de sesión; por defecto `knx_sid`. */
  cookieName?: string;
}

@Global()
@Module({})
export class SessionModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: RedisLike) {}

  static forRoot(options: SessionModuleOptions): DynamicModule {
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
        SessionStore,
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
    const client = this.redis as { quit?: () => Promise<unknown> };
    if (client instanceof Redis) await client.quit?.();
  }
}
