import type { ServerResponse } from 'node:http';
import type { AuditEventSink } from '../audit/audit-events.js';
import type { OriginPolicy } from '../origin-check.js';
import type { SessionStore } from '../session.store.js';
import type { ActorAssertionSigner } from './actor-assertion.js';
import type { Request } from './http-util.js';
import type { CompiledRoute } from './routes.js';
import type { UpstreamAuth } from './upstream-auth.js';

export interface ProxyLimits {
  /** Tamaño máximo del cuerpo de la request (bytes; por defecto 1 MiB). */
  maxBodyBytes?: number;
  /** Tamaño máximo de la respuesta del upstream (bytes; por defecto 25 MiB). */
  maxResponseBytes?: number;
  /** Timeout por intento (ms; por defecto 10 000). */
  timeoutMs?: number;
  /** Reintentos de requests idempotentes ante fallo de red o 502/503/504 (por defecto 1). */
  retries?: number;
  /** Rate limit por sesión (o IP): máximo de requests por ventana (por defecto 300 / 60 s). */
  rateLimit?: { max: number; windowMs: number };
}

export interface ProxyHandlerOptions {
  /** Base fija del upstream (`https://core.example.test`). Nunca se arma con datos del usuario. */
  upstream: string;
  routes: readonly CompiledRoute[];
  auth: UpstreamAuth;
  store: Pick<SessionStore, 'get'>;
  /** Cookie de sesión; por defecto `knx_sid`. */
  cookieName?: string;
  /** Cookie CSRF del double-submit; por defecto `knx_csrf`. */
  csrfCookieName?: string;
  /** Orígenes aceptados en mutaciones; por defecto solo el propio host (`Origin`) o `Sec-Fetch-Site: same-origin`. */
  origins?: OriginPolicy;
  assertion?: ActorAssertionSigner;
  audit?: AuditEventSink;
  /** Módulo (`orders`) que se anota en la auditoría. */
  module?: string;
  /** Identificador de este cliente M2M en la auditoría (el `client_id`). */
  clientId?: string;
  /** Hashes `id -> sha256` de las API keys que pueden leer `/internal/routes`. */
  serviceKeys?: ReadonlyMap<string, string>;
  limits?: ProxyLimits;
  log?: { warn(message: string): void; error(message: string): void };
}

export type ProxyHandler = (
  req: Request,
  res: ServerResponse,
  next?: (error?: unknown) => void,
) => Promise<void>;
