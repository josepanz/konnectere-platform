import { Inject, Injectable } from '@nestjs/common';
import { REDIS_CLIENT, SESSION_KEY_PREFIX, SESSION_OPTIONS } from './constants.js';
import type { SessionModuleOptions } from './session.module.js';
import type { StoredSession } from './types.js';

/** Contrato mínimo de Redis necesario (ioredis lo cumple). */
export interface RedisLike {
  get(key: string): Promise<string | null>;
}

@Injectable()
export class SessionStore {
  private readonly prefix: string;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: RedisLike,
    @Inject(SESSION_OPTIONS) options: SessionModuleOptions,
  ) {
    this.prefix = options.keyPrefix ?? SESSION_KEY_PREFIX;
  }

  /** Devuelve la sesión vigente o `null` (inexistente, corrupta o expirada). */
  async get(sid: string, now: number = Date.now()): Promise<StoredSession | null> {
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(sid)) return null;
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
