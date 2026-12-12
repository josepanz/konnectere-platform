import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { REDIS_CLIENT, SESSION_KEY_PREFIX, SESSION_OPTIONS } from './constants.js';
import type { SessionModuleOptions } from './session.module.js';
import type { StoredSession } from './types.js';

/** Contrato mínimo de Redis necesario para LEER (ioredis lo cumple). */
export interface RedisLike {
  get(key: string): Promise<string | null>;
}

/** Contrato de Redis necesario para ESCRIBIR sesiones (ioredis lo cumple). */
export interface RedisWritable extends RedisLike {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
}

/** Datos de una sesión nueva; el store asigna `sid` y `createdAt`. */
export type NewSession = Omit<StoredSession, 'sid' | 'createdAt'> & { createdAt?: number };

/**
 * Resultado de una escritura. `sid` es el **valor de la cookie** `knx_sid`:
 * un id opaco (estrategia `redis`) o el JWE completo (estrategia `jwt`, cambia en cada escritura).
 */
export interface SessionHandle {
  sid: string;
  session: StoredSession;
}

/**
 * Almacén de sesión. Los BFFs de dominio sólo usan `get` (vía `SessionGuard`);
 * `konnectere-auth-bff` usa también `create`, `touch`, `rotate` y `destroy`.
 * `expiresAt` de la sesión (epoch ms) gobierna la vigencia en ambas estrategias.
 */
export abstract class SessionStore {
  /** Sesión vigente para el valor de la cookie, o `null` (inexistente, corrupta o expirada). */
  abstract get(sid: string, now?: number): Promise<StoredSession | null>;
  /** Crea una sesión nueva con un identificador nuevo. */
  abstract create(data: NewSession): Promise<SessionHandle>;
  /** Persiste `session` (ya modificada, ej. nuevo `expiresAt` o tokens) bajo el mismo identificador lógico. */
  abstract touch(sid: string, session: StoredSession): Promise<SessionHandle>;
  /** Invalida la sesión. En `jwt` no hay revocación del lado servidor (el cliente borra la cookie). */
  abstract destroy(sid: string): Promise<void>;
  /** Anti session-fixation: invalida `previousSid` (si existe) y crea una sesión con un id nuevo. */
  abstract rotate(previousSid: string | undefined, data: NewSession): Promise<SessionHandle>;
}

export function isStoredSession(value: unknown): value is StoredSession {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.sid === 'string' &&
    typeof v.userId === 'string' &&
    typeof v.expiresAt === 'number' &&
    Array.isArray(v.permissions) &&
    Array.isArray(v.roles)
  );
}

const SID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

/** Estrategia `redis`: cookie opaca + `StoredSession` en Redis (`knx:sess:<sid>`), con revocación inmediata. */
@Injectable()
export class RedisSessionStore extends SessionStore {
  private readonly prefix: string;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: RedisLike,
    @Inject(SESSION_OPTIONS) options: SessionModuleOptions,
  ) {
    super();
    this.prefix = options.keyPrefix ?? SESSION_KEY_PREFIX;
  }

  async get(sid: string, now: number = Date.now()): Promise<StoredSession | null> {
    if (!SID_PATTERN.test(sid)) return null;
    const raw = await this.redis.get(`${this.prefix}${sid}`);
    if (!raw) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!isStoredSession(parsed)) return null;
    return parsed.expiresAt > now ? parsed : null;
  }

  async create(data: NewSession): Promise<SessionHandle> {
    const sid = randomBytes(32).toString('base64url');
    const session: StoredSession = { ...data, sid, createdAt: data.createdAt ?? Date.now() };
    await this.write(session);
    return { sid, session };
  }

  async touch(sid: string, session: StoredSession): Promise<SessionHandle> {
    if (!SID_PATTERN.test(sid)) throw new Error('sid inválido');
    const next: StoredSession = { ...session, sid };
    await this.write(next);
    return { sid, session: next };
  }

  async destroy(sid: string): Promise<void> {
    if (!SID_PATTERN.test(sid)) return;
    await this.writer().del(`${this.prefix}${sid}`);
  }

  async rotate(previousSid: string | undefined, data: NewSession): Promise<SessionHandle> {
    if (previousSid) await this.destroy(previousSid);
    return this.create(data);
  }

  private writer(): RedisWritable {
    const client = this.redis as Partial<RedisWritable>;
    if (typeof client.set !== 'function' || typeof client.del !== 'function') {
      throw new Error('El cliente Redis no soporta escritura (set/del)');
    }
    return client as RedisWritable;
  }

  private async write(session: StoredSession): Promise<void> {
    const ttl = Math.ceil((session.expiresAt - Date.now()) / 1000);
    if (ttl <= 0) throw new Error('La sesión ya expiró (expiresAt en el pasado)');
    await this.writer().set(`${this.prefix}${session.sid}`, JSON.stringify(session), 'EX', ttl);
  }
}
