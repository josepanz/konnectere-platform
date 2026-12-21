import { CSRF_COOKIE, SESSION_COOKIE } from './constants.js';

/** Variables de entorno (el `env` aislado de `createApp`/allinone o `process.env`). */
export type CookieEnv = Record<string, string | undefined>;

/** Prefijo por defecto de las cookies del ecosistema (`knx_sid`, `knx_csrf`). */
export const DEFAULT_COOKIE_PREFIX = 'knx';
/** Prefijo válido: minúscula inicial, 2 a 16 letras/números (`knx`, `acme`, `tkb`). */
export const COOKIE_PREFIX_PATTERN = /^[a-z][a-z0-9]{1,15}$/;

/** Cómo se emiten y leen las cookies de sesión y CSRF. Debe ser igual en auth-bff y en todos los BFFs. */
export interface CookieSettings {
  /** Prefijo de los nombres (`<prefix>_sid`, `<prefix>_csrf`); por defecto `knx`. */
  prefix: string;
  /** `Secure` (por defecto `true`; `false` solo en http local). */
  secure: boolean;
  /** `Domain` (opcional). */
  domain?: string;
}

export interface CookieNames {
  /** Cookie httpOnly de sesión: `<prefix>_sid`. */
  session: string;
  /** Cookie legible del double-submit: `<prefix>_csrf`. */
  csrf: string;
}

/** Opciones de `res.cookie` (Express) para las cookies del ecosistema. */
export interface CookieOptions {
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  domain?: string;
  /** Milisegundos (como `res.cookie` de Express). */
  maxAge?: number;
}

const TRUE = new Set(['1', 'true', 'yes', 'on']);
const FALSE = new Set(['0', 'false', 'no', 'off']);

/** Booleano de una variable de entorno; vacío o ausente = `fallback`; otro valor falla al arrancar. */
export function envFlag(env: CookieEnv, name: string, fallback: boolean): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === '') return fallback;
  if (TRUE.has(raw)) return true;
  if (FALSE.has(raw)) return false;
  throw new Error(`${name} inválida: ${env[name]} (usar true|false)`);
}

/** Valida un prefijo de cookie (`COOKIE_PREFIX`). Vacío o ausente = `knx`. */
export function parseCookiePrefix(raw: string | undefined): string {
  const value = raw?.trim();
  if (!value) return DEFAULT_COOKIE_PREFIX;
  if (!COOKIE_PREFIX_PATTERN.test(value)) {
    throw new Error(
      `COOKIE_PREFIX inválido: ${value} (minúscula inicial y 2 a 16 letras/números, p. ej. knx o acme)`,
    );
  }
  return value;
}

/**
 * Configuración de cookies desde variables de entorno: `COOKIE_PREFIX` (por defecto `knx`), `COOKIE_SECURE` (por
 * defecto `true`) y `COOKIE_DOMAIN` (opcional). Son las mismas que lee auth-bff, que es quien emite las cookies.
 */
export function cookieSettingsFromEnv(env: CookieEnv = process.env): CookieSettings {
  const domain = env.COOKIE_DOMAIN?.trim();
  return {
    prefix: parseCookiePrefix(env.COOKIE_PREFIX),
    secure: envFlag(env, 'COOKIE_SECURE', true),
    ...(domain ? { domain } : {}),
  };
}

/** Configuración por defecto (`knx`, `Secure`, sin dominio). */
export const DEFAULT_COOKIE_SETTINGS: CookieSettings = Object.freeze({
  prefix: DEFAULT_COOKIE_PREFIX,
  secure: true,
});

/** Nombres de las cookies para una configuración. */
export function cookieNames(settings: CookieSettings = DEFAULT_COOKIE_SETTINGS): CookieNames {
  const prefix = parseCookiePrefix(settings.prefix);
  return {
    session: prefix === DEFAULT_COOKIE_PREFIX ? SESSION_COOKIE : `${prefix}_sid`,
    csrf: prefix === DEFAULT_COOKIE_PREFIX ? CSRF_COOKIE : `${prefix}_csrf`,
  };
}

/** Nombres de las cookies desde el entorno (`COOKIE_PREFIX`, `COOKIE_SECURE`, `COOKIE_DOMAIN`). */
export function cookieNamesFromEnv(env: CookieEnv = process.env): CookieNames {
  return cookieNames(cookieSettingsFromEnv(env));
}

/** Nombre de la cookie de sesión (`<prefix>_sid`) según el entorno. */
export function sessionCookieName(env: CookieEnv = process.env): string {
  return cookieNamesFromEnv(env).session;
}

/** Nombre de la cookie CSRF (`<prefix>_csrf`) según el entorno. */
export function csrfCookieName(env: CookieEnv = process.env): string {
  return cookieNamesFromEnv(env).csrf;
}

function withMaxAge(options: CookieOptions, maxAgeSeconds: number | undefined): CookieOptions {
  return maxAgeSeconds === undefined ? options : { ...options, maxAge: maxAgeSeconds * 1000 };
}

/** Opciones de la cookie de sesión: httpOnly, `SameSite=Lax`, `Path=/`, `Secure` y `Domain` según la configuración. */
export function sessionCookieOptions(
  settings: Pick<CookieSettings, 'secure' | 'domain'>,
  maxAgeSeconds?: number,
): CookieOptions {
  return withMaxAge(
    {
      httpOnly: true,
      secure: settings.secure,
      sameSite: 'lax',
      path: '/',
      ...(settings.domain ? { domain: settings.domain } : {}),
    },
    maxAgeSeconds,
  );
}

/** Opciones de la cookie CSRF: legible por el MFE (no httpOnly), `SameSite=Lax`, `Path=/`, `Secure` y `Domain`. */
export function csrfCookieOptions(
  settings: Pick<CookieSettings, 'secure' | 'domain'>,
  maxAgeSeconds?: number,
): CookieOptions {
  return withMaxAge(
    {
      httpOnly: false,
      secure: settings.secure,
      sameSite: 'lax',
      path: '/',
      ...(settings.domain ? { domain: settings.domain } : {}),
    },
    maxAgeSeconds,
  );
}
