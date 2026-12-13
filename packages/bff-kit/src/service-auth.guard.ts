import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { SERVICE_AUTH_OPTIONS } from './constants.js';
import type { RequestLike } from './types.js';

export const SERVICE_API_KEY_HEADER = 'x-api-key';

export interface ServiceIdentity {
  /** Identificador del servicio llamador (el `id` de `SERVICE_API_KEYS`). */
  id: string;
}

export interface ServiceAuthOptions {
  /** Mapa `id -> sha256 hex` de la API key. */
  keys: ReadonlyMap<string, string>;
}

export interface ServiceRequestLike extends RequestLike {
  service?: ServiceIdentity;
}

const HEX_SHA256 = /^[a-f0-9]{64}$/i;

/**
 * Parsea `id:sha256hex[,id:sha256hex]` (formato de la variable `SERVICE_API_KEYS`).
 * Generar el hash: `printf '%s' "$KEY" | sha256sum`.
 */
export function parseServiceApiKeys(raw: string | undefined): ReadonlyMap<string, string> {
  const keys = new Map<string, string>();
  for (const part of (raw ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)) {
    const index = part.indexOf(':');
    const id = index > 0 ? part.slice(0, index) : '';
    const hash = index > 0 ? part.slice(index + 1) : '';
    if (!id || !HEX_SHA256.test(hash)) {
      throw new Error('SERVICE_API_KEYS debe tener el formato id:sha256hex[,id:sha256hex]');
    }
    keys.set(id, hash.toLowerCase());
  }
  return keys;
}

/**
 * Guard M2M: valida `X-Api-Key` contra los hashes SHA-256 configurados, en tiempo constante
 * (se recorren todas las entradas sin cortocircuitar). Deja `request.service`.
 */
@Injectable()
export class ServiceAuthGuard implements CanActivate {
  constructor(@Inject(SERVICE_AUTH_OPTIONS) private readonly options: ServiceAuthOptions) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<ServiceRequestLike>();
    const header = request.headers[SERVICE_API_KEY_HEADER];
    const key = Array.isArray(header) ? header[0] : header;
    if (!key) throw new UnauthorizedException('API key requerida');
    const digest = createHash('sha256').update(key).digest();
    let matched: string | undefined;
    for (const [id, hash] of this.options.keys) {
      const expected = Buffer.from(hash, 'hex');
      // Un hash mal formado (mapa armado a mano) no puede coincidir; sin esto `timingSafeEqual`
      // lanza RangeError y la request termina en 500 en vez de 401.
      const equal = expected.length === digest.length && timingSafeEqual(digest, expected);
      if (equal && matched === undefined) matched = id;
    }
    if (matched === undefined) throw new UnauthorizedException('API key inválida');
    request.service = { id: matched };
    return true;
  }
}

/** Inyecta la identidad del servicio autenticado por `ServiceAuthGuard`. */
export const CurrentService = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ServiceIdentity => {
    const service = context.switchToHttp().getRequest<ServiceRequestLike>().service;
    if (!service) throw new UnauthorizedException('Servicio no autenticado');
    return service;
  },
);
