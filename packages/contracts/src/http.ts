import { ProblemError, problemFromResponse } from './problem.js';

export interface RequestOptions {
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
}

/** Cliente HTTP por módulo. `baseUrl` = `/api/<id>/v1`. Lanza `ProblemError` ante respuestas no 2xx. */
export interface HttpClient {
  readonly baseUrl: string;
  get<T = unknown>(path: string, options?: RequestOptions): Promise<T>;
  post<T = unknown, B = unknown>(path: string, body?: B, options?: RequestOptions): Promise<T>;
  put<T = unknown, B = unknown>(path: string, body?: B, options?: RequestOptions): Promise<T>;
  patch<T = unknown, B = unknown>(path: string, body?: B, options?: RequestOptions): Promise<T>;
  delete<T = unknown>(path: string, options?: RequestOptions): Promise<T>;
}

export interface FetchHttpClientOptions {
  /** Id del módulo; define `baseUrl` = `/api/<moduleId>/v1` salvo que se pase `baseUrl`. */
  moduleId?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Lee el token CSRF (por defecto `readCsrfToken`: cookie `__Host-<prefix>_csrf` o `<prefix>_csrf`). */
  getCsrfToken?: () => string | undefined;
  /** Genera el X-Request-Id (por defecto, `crypto.randomUUID`). */
  requestId?: () => string;
}

/** Nombre por defecto de la cookie CSRF (`COOKIE_PREFIX=knx`). El real sale de `csrfCookieName()`. */
export const CSRF_COOKIE = 'knx_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';
export const REQUEST_ID_HEADER = 'X-Request-Id';
/** Prefijo por defecto de las cookies del ecosistema. */
export const DEFAULT_COOKIE_PREFIX = 'knx';
/** Mismo patrón que valida bff-kit (`COOKIE_PREFIX`). */
export const COOKIE_PREFIX_PATTERN = /^[a-z][a-z0-9]{1,15}$/;
/** Prefijo `__Host-` que bff-kit/auth-bff agregan a la cookie CSRF cuando es `Secure` y sin `Domain`. */
export const HOST_COOKIE_PREFIX = '__Host-';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Config runtime que publica el shell en `window.__KNX_ENV__` (`/config/env.js`). */
interface RuntimeEnvHolder {
  __KNX_ENV__?: { COOKIE_PREFIX?: unknown } | null;
}

/**
 * Prefijo de cookies de la instancia: `window.__KNX_ENV__.COOKIE_PREFIX` (lo publica el shell en `/config/env.js`) si es
 * válido; si falta o es inválido, `knx`.
 */
export function cookiePrefix(): string {
  const env = (globalThis as RuntimeEnvHolder).__KNX_ENV__;
  const raw = env && typeof env === 'object' ? env.COOKIE_PREFIX : undefined;
  return typeof raw === 'string' && COOKIE_PREFIX_PATTERN.test(raw.trim())
    ? raw.trim()
    : DEFAULT_COOKIE_PREFIX;
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const head = `${name}=`;
  const entry = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(head));
  if (!entry) return undefined;
  const raw = entry.slice(head.length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Nombres candidatos de la cookie CSRF, en orden: `__Host-<prefix>_csrf` y `<prefix>_csrf`. */
export function csrfCookieNames(): [string, string] {
  const plain = `${cookiePrefix()}_csrf`;
  return [`${HOST_COOKIE_PREFIX}${plain}`, plain];
}

/** Nombre de la cookie CSRF de la instancia: el candidato presente en `document.cookie` o, si no hay, `<prefix>_csrf`. */
export function csrfCookieName(): string {
  const [host, plain] = csrfCookieNames();
  return readCookie(host) !== undefined ? host : plain;
}

/**
 * Token CSRF del double-submit para el header `X-CSRF-Token`: cookie `__Host-<prefix>_csrf` y, si no está,
 * `<prefix>_csrf`. Los MFE que arman requests a mano (sin `createFetchHttpClient`) deben usar esto en vez de leer la
 * cookie con una regex.
 */
export function readCsrfToken(): string | undefined {
  for (const name of csrfCookieNames()) {
    const value = readCookie(name);
    if (value) return value;
  }
  return undefined;
}

/** Sin regex: `/\/+$/` es de tiempo superlineal ante muchas barras seguidas. */
function trimSlashes(value: string, side: 'start' | 'end'): string {
  let start = 0;
  let end = value.length;
  if (side === 'start') while (start < end && value[start] === '/') start += 1;
  else while (end > start && value[end - 1] === '/') end -= 1;
  return value.slice(start, end);
}

function buildUrl(base: string, path: string, query: RequestOptions['query']): string {
  const joined = `${trimSlashes(base, 'end')}/${trimSlashes(path, 'start')}`;
  if (!query) return joined;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${joined}?${qs}` : joined;
}

/** Implementación de referencia basada en fetch: cookies de sesión, CSRF double-submit y X-Request-Id. */
export function createFetchHttpClient(options: FetchHttpClientOptions): HttpClient {
  const baseUrl = options.baseUrl ?? (options.moduleId ? `/api/${options.moduleId}/v1` : undefined);
  if (!baseUrl) throw new Error('createFetchHttpClient requiere `moduleId` o `baseUrl`');
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const getCsrf = options.getCsrfToken ?? readCsrfToken;
  const newRequestId = options.requestId ?? (() => crypto.randomUUID());

  async function send<T>(
    method: string,
    path: string,
    body: unknown,
    opts?: RequestOptions,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json, application/problem+json',
      [REQUEST_ID_HEADER]: newRequestId(),
      ...opts?.headers,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (!SAFE_METHODS.has(method)) {
      const csrf = getCsrf();
      if (csrf) headers[CSRF_HEADER] = csrf;
    }
    const init: RequestInit = { method, headers, credentials: 'include' };
    if (body !== undefined) init.body = JSON.stringify(body);
    if (opts?.signal) init.signal = opts.signal;

    const response = await doFetch(buildUrl(baseUrl as string, path, opts?.query), init);
    if (!response.ok) throw new ProblemError(await problemFromResponse(response));
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      // 2xx con cuerpo no JSON (proxy, página HTML): se informa como ProblemError, no SyntaxError.
      throw new ProblemError({
        type: 'about:blank',
        title: 'Respuesta no válida',
        status: 502,
        detail: `El servidor respondió ${response.status} con un cuerpo que no es JSON`,
      });
    }
  }

  return {
    baseUrl,
    get: (path, opts) => send('GET', path, undefined, opts),
    post: (path, body, opts) => send('POST', path, body, opts),
    put: (path, body, opts) => send('PUT', path, body, opts),
    patch: (path, body, opts) => send('PATCH', path, body, opts),
    delete: (path, opts) => send('DELETE', path, undefined, opts),
  };
}
