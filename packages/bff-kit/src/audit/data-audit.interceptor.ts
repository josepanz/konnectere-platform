import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { headerValue } from '../cookies.js';
import type { RequestLike } from '../types.js';
import type { ServiceRequestLike } from '../service-auth.guard.js';
import { type AuditContext, runWithAuditContext } from './context.js';
import { REASON_MAX, maskIp, summarizeUserAgent } from './sanitize.js';

export const CHANGE_REASON_HEADER = 'x-change-reason';
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export type AuditRequest = ServiceRequestLike & {
  ip?: string;
  body?: unknown;
};

/** Actor de la request: `user:<id>` (sesión), `service:<id>` (M2M) o vacío (sistema). */
export function actorOf(request: AuditRequest): string {
  if (request.session) return `user:${request.session.userId}`;
  if (request.service) return `service:${request.service.id}`;
  return '';
}

const RFC8187_PREFIX = /^utf-8''/i;

/**
 * Los headers HTTP no transportan UTF-8 de forma fiable: el valor se acepta crudo (ASCII), con
 * percent-encoding (`encodeURIComponent`) o en la forma RFC 8187 `UTF-8''...`. Un valor que no se
 * puede decodificar (p. ej. un `%` suelto) se deja tal cual.
 */
export function decodeReasonHeader(value: string): string {
  const rfc8187 = RFC8187_PREFIX.test(value);
  if (!rfc8187 && !/%[0-9a-f]{2}/i.test(value)) return value;
  try {
    return decodeURIComponent(rfc8187 ? value.replace(RFC8187_PREFIX, '') : value);
  } catch {
    return value;
  }
}

/** Motivo del cambio: header `X-Change-Reason` o campo `reason` del cuerpo (gana el header). */
export function reasonOf(request: AuditRequest): string | undefined {
  const header = headerValue(request.headers[CHANGE_REASON_HEADER]);
  if (header) {
    const decoded = decodeReasonHeader(header).trim();
    if (decoded) return decoded.slice(0, REASON_MAX);
  }
  const body = request.body;
  if (typeof body === 'object' && body !== null && 'reason' in body) {
    const reason = (body as { reason?: unknown }).reason;
    if (typeof reason === 'string' && reason.trim()) return reason.slice(0, REASON_MAX);
  }
  return undefined;
}

export function contextOf(request: AuditRequest): AuditContext {
  return {
    actor: actorOf(request),
    reason: reasonOf(request),
    traceId: request.traceId ?? request.requestId,
    ip: maskIp(request.ip),
    userAgent: summarizeUserAgent(headerValue(request.headers['user-agent'])),
    source: request.service ? 'm2m' : 'http',
  };
}

/**
 * En requests mutantes deja el contexto de auditoría (actor, motivo, traza, IP enmascarada,
 * user-agent resumido) como contexto ambiente; `DataAuditService.run` / `withAuditContext` lo
 * convierten en los GUC `knx.*` dentro de la transacción. Registrar DESPUÉS de los guards
 * (los interceptores de Nest corren tras ellos, así que la sesión ya está cargada).
 */
@Injectable()
export class DataAuditInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<RequestLike & AuditRequest>();
    if (!MUTATING.has(request.method.toUpperCase())) return next.handle();
    const ctx = contextOf(request);
    return new Observable((subscriber) =>
      runWithAuditContext(ctx, () => next.handle().subscribe(subscriber)),
    );
  }
}
