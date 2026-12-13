import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { SESSION_OPTIONS } from './constants.js';
import type { SessionModuleOptions } from './session.module.js';
import {
  isStoredSession,
  type NewSession,
  type SessionHandle,
  SessionStore,
} from './session.store.js';
import type { StoredSession } from './types.js';

/** Clave simétrica (32 bytes) identificada por `kid` para rotación. */
export interface JwtSessionKey {
  kid: string;
  /** 32 bytes (AES-256-GCM) codificados en base64 o base64url. */
  secret: string;
}

export interface JwtSessionOptions {
  /** Claves vigentes. La primera (o `activeKid`) cifra; todas descifran. */
  keys: readonly JwtSessionKey[];
  activeKid?: string;
  /** Tamaño máximo del JWE en bytes (por defecto 3500; límite práctico de 4KB por cookie). */
  maxBytes?: number;
}

export const DEFAULT_JWT_MAX_BYTES = 3500;

export class SessionTooLargeError extends Error {
  constructor(size: number, max: number) {
    super(
      `La sesión cifrada pesa ${size} bytes (máx. ${max}) y no cabe en una cookie. ` +
        'Use SESSION_STRATEGY=redis o reduzca los tokens/permisos almacenados.',
    );
    this.name = 'SessionTooLargeError';
  }
}

function toKey(secret: string): Uint8Array {
  const bytes = new Uint8Array(Buffer.from(secret, 'base64url'));
  if (bytes.length !== 32) throw new Error('Las claves de sesión JWT deben ser de 32 bytes');
  return bytes;
}

/**
 * Estrategia `jwt` (stateless): la cookie `knx_sid` es un JWE (`dir` + `A256GCM`) con la `StoredSession`.
 * Sin revocación del lado servidor: la sesión vive hasta `expiresAt`. Cada escritura emite un JWE nuevo.
 */
@Injectable()
export class JwtSessionStore extends SessionStore {
  private readonly keys = new Map<string, Uint8Array>();
  private readonly activeKid: string;
  private readonly maxBytes: number;

  constructor(@Inject(SESSION_OPTIONS) options: SessionModuleOptions) {
    super();
    const jwt = options.jwt;
    if (!jwt || jwt.keys.length === 0) {
      throw new Error('SESSION_STRATEGY=jwt requiere al menos una clave (SESSION_JWT_KEYS)');
    }
    for (const key of jwt.keys) this.keys.set(key.kid, toKey(key.secret));
    const first = jwt.keys[0];
    this.activeKid = jwt.activeKid ?? (first as JwtSessionKey).kid;
    if (!this.keys.has(this.activeKid)) throw new Error(`activeKid desconocido: ${this.activeKid}`);
    const maxBytes = jwt.maxBytes ?? DEFAULT_JWT_MAX_BYTES;
    if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
      throw new Error(`jwt.maxBytes inválido: ${String(maxBytes)} (usar un entero positivo)`);
    }
    this.maxBytes = maxBytes;
  }

  async get(token: string, now: number = Date.now()): Promise<StoredSession | null> {
    if (!token || token.length > 8192 || token.split('.').length !== 5) return null;
    try {
      const { payload } = await jwtDecrypt(
        token,
        async (header) => {
          const key = header.kid ? this.keys.get(header.kid) : undefined;
          if (!key) throw new Error('kid desconocido');
          return key;
        },
        { keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] },
      );
      const session: unknown = payload.session;
      if (!isStoredSession(session)) return null;
      return session.expiresAt > now ? session : null;
    } catch {
      return null;
    }
  }

  async create(data: NewSession): Promise<SessionHandle> {
    const sid = randomBytes(16).toString('base64url');
    return this.seal({ ...data, sid, createdAt: data.createdAt ?? Date.now() });
  }

  async touch(_sid: string, session: StoredSession): Promise<SessionHandle> {
    return this.seal(session);
  }

  async destroy(): Promise<void> {
    // Stateless: no hay nada que borrar en el servidor.
  }

  async rotate(_previousSid: string | undefined, data: NewSession): Promise<SessionHandle> {
    return this.create(data);
  }

  private async seal(session: StoredSession): Promise<SessionHandle> {
    const key = this.keys.get(this.activeKid) as Uint8Array;
    const token = await new EncryptJWT({ session: session as unknown as Record<string, unknown> })
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM', kid: this.activeKid })
      .setIssuedAt()
      .setExpirationTime(Math.ceil(session.expiresAt / 1000))
      .encrypt(key);
    const size = Buffer.byteLength(token);
    if (size > this.maxBytes) throw new SessionTooLargeError(size, this.maxBytes);
    return { sid: token, session };
  }
}
