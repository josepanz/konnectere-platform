import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { CSRF_COOKIE, CSRF_HEADER } from './constants.js';
import { headerValue, parseCookies } from './cookies.js';
import type { RequestLike } from './types.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * CSRF double-submit: en métodos no seguros, cookie `knx_csrf` debe ser igual al header `X-CSRF-Token`.
 *
 * Decisión de seguridad: NO respeta `@Public()`. `@Public()` significa "no exige sesión", no "no hay
 * credenciales ambientales": una ruta pública mutante (login, forgot) sigue expuesta a CSRF (login CSRF)
 * y una ruta con sesión opcional también. Fallar cerrado evita que marcar una ruta como pública
 * desactive la defensa por accidente. Las rutas que no pueden aportar token (M2M con `X-Api-Key`,
 * webhooks) no deben llevar `CsrfGuard`: aplicarlo por controlador/ruta en vez de `APP_GUARD`.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestLike>();
    if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
    const cookie = parseCookies(request.headers.cookie)[CSRF_COOKIE];
    const header = headerValue(request.headers[CSRF_HEADER]);
    if (!cookie || !header || !safeEqual(cookie, header)) {
      throw new ForbiddenException('Token CSRF inválido');
    }
    return true;
  }
}
