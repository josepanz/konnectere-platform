import { timingSafeEqual } from 'node:crypto';
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from '../constants.js';
import { headerValue, parseCookies } from '../cookies.js';
import { checkRequestOrigin, DEFAULT_ORIGIN_POLICY, type OriginPolicy } from '../origin-check.js';
import type { ProxyHandlerOptions } from './handler-types.js';
import type { Request } from './http-util.js';

/** Cookies de sesión/CSRF y política de origen del proxy. */
export interface ProxyCsrfConfig {
  cookieName: string;
  csrfCookieName: string;
  origins: OriginPolicy;
}

/** Por defecto `knx_sid`/`knx_csrf` y solo el propio host; `ProxyModule` pasa los de `COOKIE_PREFIX` y `origins`. */
export function proxyCsrfConfig(options: ProxyHandlerOptions): ProxyCsrfConfig {
  return {
    cookieName: options.cookieName ?? SESSION_COOKIE,
    csrfCookieName: options.csrfCookieName ?? CSRF_COOKIE,
    origins: options.origins ?? DEFAULT_ORIGIN_POLICY,
  };
}

/**
 * Motivo del rechazo de una mutación o `undefined` si pasa: origen permitido (`Origin`/`Sec-Fetch-Site`; el proxy siempre
 * lleva sesión) y double-submit (cookie CSRF igual a `X-CSRF-Token`, en tiempo constante).
 */
export function proxyCsrfRejection(req: Request, config: ProxyCsrfConfig): string | undefined {
  const origin = checkRequestOrigin(req.headers, config.origins, {
    hasSessionCookie: true,
    serviceToService: false,
  });
  if (origin) return `origin:${origin}`;
  const cookie = parseCookies(req.headers.cookie)[config.csrfCookieName];
  const header = headerValue(req.headers[CSRF_HEADER]);
  const a = Buffer.from(cookie ?? '');
  const b = Buffer.from(header ?? '');
  return !cookie || !header || a.length !== b.length || !timingSafeEqual(a, b) ? 'csrf' : undefined;
}
