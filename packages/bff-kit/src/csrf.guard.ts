import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import type { AuditEventSink } from './audit/audit-events.js';
import { maskIp, summarizeUserAgent } from './audit/sanitize.js';
import { AUDIT_EVENT_SINK } from './audit/types.js';
import { CSRF_HEADER, SESSION_OPTIONS } from './constants.js';
import { type CookieNames, cookieNames } from './cookie-config.js';
import { headerValue, parseCookies } from './cookies.js';
import {
  checkRequestOrigin,
  DEFAULT_ORIGIN_POLICY,
  type OriginPolicy,
  type OriginRejection,
} from './origin-check.js';
import { SERVICE_API_KEY_HEADER } from './service-auth.guard.js';
import { SERVICE_TO_SERVICE_KEY } from './service-to-service.js';
import type { SessionModuleOptions } from './session.module.js';
import type { RequestLike } from './types.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * CSRF en métodos no seguros, en dos capas:
 * 1. Origen (`checkRequestOrigin`): `Origin` del propio host o de `SessionModuleOptions.origins`; sin `Origin`,
 *    `Sec-Fetch-Site` (`cross-site` se rechaza); sin ninguno, solo clientes sin cookie de sesión o rutas
 *    `@ServiceToService()`.
 * 2. Double-submit: la cookie CSRF (`__Host-<prefix>_csrf` con `Secure` y sin `Domain`, si no `<prefix>_csrf`;
 *    ver `SessionModuleOptions.cookies`) debe ser igual al header `X-CSRF-Token`.
 * Un rechazo es 403 (problem+json con `ProblemDetailsFilter`) y emite `CSRF_REJECTED` (o un warning si no hay sink).
 *
 * Decisión de seguridad: NO respeta `@Public()`. `@Public()` significa "no exige sesión", no "no hay
 * credenciales ambientales": una ruta pública mutante (login, forgot) sigue expuesta a CSRF (login CSRF)
 * y una ruta con sesión opcional también. Fallar cerrado evita que marcar una ruta como pública
 * desactive la defensa por accidente. Las rutas que no pueden aportar token (M2M con `X-Api-Key`,
 * webhooks) no deben llevar `CsrfGuard`: aplicarlo por controlador/ruta en vez de `APP_GUARD`.
 *
 * Excepción explícita y acotada: una ruta marcada con `@ServiceToService()` (que además le aplica
 * `ServiceAuthGuard`) se exime SOLO si la request trae `X-Api-Key` y NINGUNA cookie de sesión
 * (`<prefix>_sid`). Con cookie de sesión el CSRF se exige igual: un navegador autenticado no puede usar
 * una ruta M2M para saltarse la defensa. Los guards globales corren antes que los de la ruta, por eso
 * la exención no depende de `request.service` sino de la marca + header; la validez de la clave la
 * decide `ServiceAuthGuard`, que la propia marca aplica.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly names: CookieNames;
  private readonly origins: OriginPolicy;
  private readonly logger = new Logger('CsrfGuard');

  constructor(
    @Optional() private readonly reflector?: Reflector,
    @Optional() @Inject(SESSION_OPTIONS) options?: SessionModuleOptions,
    @Optional() @Inject(AUDIT_EVENT_SINK) private readonly auditSink?: AuditEventSink,
  ) {
    const names = cookieNames(options?.cookies);
    this.names = options?.cookieName ? { ...names, session: options.cookieName } : names;
    this.origins = options?.origins ?? DEFAULT_ORIGIN_POLICY;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestLike>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
    const cookies = parseCookies(request.headers.cookie);
    const marked = this.isMarkedServiceToService(context);
    if (marked && this.isServiceCall(request, cookies)) return true;
    const failure = this.failure(request, cookies, marked);
    if (failure) this.reject(request, failure);
    return failure === undefined;
  }

  private failure(
    request: RequestLike,
    cookies: Record<string, string>,
    serviceToService: boolean,
  ): OriginRejection | 'token' | undefined {
    const origin = checkRequestOrigin(request.headers, this.origins, {
      hasSessionCookie: Boolean(cookies[this.names.session]),
      serviceToService,
    });
    if (origin) return origin;
    const cookie = cookies[this.names.csrf];
    const header = headerValue(request.headers[CSRF_HEADER]);
    return !cookie || !header || !safeEqual(cookie, header) ? 'token' : undefined;
  }

  private isMarkedServiceToService(context: ExecutionContext): boolean {
    const marked = this.reflector?.getAllAndOverride<boolean | undefined>(SERVICE_TO_SERVICE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    return marked === true;
  }

  private isServiceCall(request: RequestLike, cookies: Record<string, string>): boolean {
    if (cookies[this.names.session]) return false;
    return Boolean(headerValue(request.headers[SERVICE_API_KEY_HEADER]));
  }

  /** 403 + evento `CSRF_REJECTED` (best-effort: un fallo del sink nunca cambia la respuesta). */
  private reject(request: RequestLike, reason: OriginRejection | 'token'): never {
    const path = (request.url ?? '').split('?')[0] ?? '';
    const resource = `${request.method} ${path}`.slice(0, 200);
    const origin = headerValue(request.headers.origin)?.slice(0, 200);
    if (this.auditSink) {
      try {
        const pending = this.auditSink.emit({
          code: 'CSRF_REJECTED',
          outcome: 'denied',
          actor: 'anonymous',
          resource,
          traceId: request.traceId ?? request.requestId,
          ip: maskIp(request.ip),
          userAgent: summarizeUserAgent(headerValue(request.headers['user-agent'])),
          detail: { resource, reason, ...(origin ? { origin } : {}) },
        });
        void Promise.resolve(pending).catch(() => undefined);
      } catch {
        // La auditoría no puede romper la defensa.
      }
    } else {
      this.logger.warn(
        `CSRF_REJECTED ${resource} (${reason}${origin ? `, origin ${origin}` : ''})`,
      );
    }
    throw new ForbiddenException(
      reason === 'token' ? 'Token CSRF inválido' : 'Origen de la solicitud no permitido',
    );
  }
}
