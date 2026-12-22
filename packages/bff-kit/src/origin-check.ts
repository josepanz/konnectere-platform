import { envFlag, type CookieEnv } from './cookie-config.js';
import { headerValue } from './cookies.js';

/**
 * Política de origen para métodos no seguros (defensa en profundidad sobre el double-submit CSRF).
 * Un `Origin` igual al host de la request (`Host`) siempre se acepta; el resto debe estar en `allowedOrigins`.
 */
export interface OriginPolicy {
  /** Orígenes permitidos (`https://app.acme.test`), normalizados con `new URL(x).origin`. */
  allowedOrigins: readonly string[];
  /** Sin `Origin`: aceptar `Sec-Fetch-Site: same-site` (subdominio hermano). Por defecto `false`. */
  allowSameSite: boolean;
}

/** Motivo de rechazo (va al `reason` de la auditoría y al log). */
export type OriginRejection =
  'origin-not-allowed' | 'cross-site' | 'same-site-not-allowed' | 'no-origin-with-session';

export interface OriginCheckContext {
  /** La request trae cookie de sesión (navegador autenticado). */
  hasSessionCookie: boolean;
  /** La ruta es `@ServiceToService()` (cliente no navegador con `X-Api-Key`). */
  serviceToService: boolean;
}

export const DEFAULT_ORIGIN_POLICY: OriginPolicy = Object.freeze({
  allowedOrigins: Object.freeze([]) as readonly string[],
  allowSameSite: false,
});

function normalizeOrigin(raw: string, name: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name}: origen inválido '${raw}' (usar https://host[:puerto])`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new Error(`${name}: origen inválido '${raw}' (solo http/https)`);
  return url.origin;
}

/**
 * Política desde el entorno: `ALLOWED_ORIGINS` (CSV de orígenes); si falta, el origen de `APP_BASE_URL` (la misma variable
 * de auth-bff) o `PUBLIC_APP_URL`. `CSRF_ALLOW_SAME_SITE=true` acepta `Sec-Fetch-Site: same-site`. Falla al arrancar ante un
 * origen mal formado.
 */
export function originPolicyFromEnv(env: CookieEnv = process.env): OriginPolicy {
  const listed = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => normalizeOrigin(item, 'ALLOWED_ORIGINS'));
  const fallback = ['APP_BASE_URL', 'PUBLIC_APP_URL']
    .filter((name) => env[name]?.trim())
    .map((name) => normalizeOrigin((env[name] as string).trim(), name));
  return {
    allowedOrigins: [...new Set(listed.length > 0 ? listed : fallback)],
    allowSameSite: envFlag(env, 'CSRF_ALLOW_SAME_SITE', false),
  };
}

function sameHost(origin: string, host: string | undefined): boolean {
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.trim().toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Valida el origen de una request no segura:
 * - con `Origin`: debe ser el del host de la request o estar en `allowedOrigins` (`null` se rechaza);
 * - sin `Origin`, con `Sec-Fetch-Site`: `same-origin` y `none` pasan, `same-site` solo con `allowSameSite`, `cross-site` no;
 * - sin ninguno de los dos (clientes que no son navegador): solo si no hay cookie de sesión o la ruta es `@ServiceToService()`.
 * Devuelve el motivo del rechazo o `undefined` si pasa.
 */
export function checkRequestOrigin(
  headers: Record<string, string | string[] | undefined>,
  policy: OriginPolicy,
  context: OriginCheckContext,
): OriginRejection | undefined {
  const origin = headerValue(headers.origin)?.trim();
  if (origin) {
    if (sameHost(origin, headerValue(headers.host))) return undefined;
    return policy.allowedOrigins.includes(origin) ? undefined : 'origin-not-allowed';
  }
  const site = headerValue(headers['sec-fetch-site'])?.trim().toLowerCase();
  if (site) {
    if (site === 'same-origin' || site === 'none') return undefined;
    if (site === 'same-site') return policy.allowSameSite ? undefined : 'same-site-not-allowed';
    return 'cross-site';
  }
  return context.hasSessionCookie && !context.serviceToService
    ? 'no-origin-with-session'
    : undefined;
}
