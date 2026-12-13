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
  /** Lee el token CSRF (por defecto, cookie `knx_csrf`). */
  getCsrfToken?: () => string | undefined;
  /** Genera el X-Request-Id (por defecto, `crypto.randomUUID`). */
  requestId?: () => string;
}

export const CSRF_COOKIE = 'knx_csrf';
export const CSRF_HEADER = 'X-CSRF-Token';
export const REQUEST_ID_HEADER = 'X-Request-Id';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function readCsrfCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const prefix = `${CSRF_COOKIE}=`;
  const entry = document.cookie.split('; ').find((part) => part.startsWith(prefix));
  return entry ? decodeURIComponent(entry.slice(prefix.length)) : undefined;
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
  const getCsrf = options.getCsrfToken ?? readCsrfCookie;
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
