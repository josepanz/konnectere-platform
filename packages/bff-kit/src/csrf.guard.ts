import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import { CSRF_HEADER, SESSION_OPTIONS } from './constants.js';
import { type CookieNames, cookieNames } from './cookie-config.js';
import { headerValue, parseCookies } from './cookies.js';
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
 * CSRF double-submit: en métodos no seguros, la cookie CSRF (`<prefix>_csrf`, por defecto `knx_csrf`; ver
 * `SessionModuleOptions.cookies`) debe ser igual al header `X-CSRF-Token`.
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

  constructor(
    @Optional() private readonly reflector?: Reflector,
    @Optional() @Inject(SESSION_OPTIONS) options?: SessionModuleOptions,
  ) {
    const names = cookieNames(options?.cookies);
    this.names = options?.cookieName ? { ...names, session: options.cookieName } : names;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestLike>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
    if (this.isServiceCall(context, request)) return true;
    const cookie = parseCookies(request.headers.cookie)[this.names.csrf];
    const header = headerValue(request.headers[CSRF_HEADER]);
    if (!cookie || !header || !safeEqual(cookie, header)) {
      throw new ForbiddenException('Token CSRF inválido');
    }
    return true;
  }

  private isServiceCall(context: ExecutionContext, request: RequestLike): boolean {
    const marked = this.reflector?.getAllAndOverride<boolean | undefined>(SERVICE_TO_SERVICE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (marked !== true) return false;
    if (parseCookies(request.headers.cookie)[this.names.session]) return false;
    return Boolean(headerValue(request.headers[SERVICE_API_KEY_HEADER]));
  }
}
