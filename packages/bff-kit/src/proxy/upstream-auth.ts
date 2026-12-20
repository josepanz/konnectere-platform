import type { Agent } from 'node:https';
import { Agent as HttpsAgent } from 'node:https';
import { createHash } from 'node:crypto';
import type { StoredSession } from '../types.js';

export type UpstreamAuthMode =
  'none' | 'session-token' | 'token-exchange' | 'client-credentials' | 'mtls' | 'legacy-basic';

/** Cómo obtiene el proxy un access token nuevo de la sesión (lo hace auth-bff; ver `SessionRefreshOptions`). */
export interface SessionRefreshOptions {
  /** `POST <url>` con `{ "sid": "<cookie knx_sid>" }`. Ej. `http://auth-bff/api/auth/v1/internal/session/refresh`. */
  url: string;
  /** API key M2M del proxy en auth-bff (`X-Api-Key`; en auth-bff vía `SERVICE_API_KEYS`). */
  apiKey: string;
  timeoutMs?: number;
}

export interface TokenEndpointOptions {
  tokenUrl: string;
  clientId: string;
  /** Uno o dos secretos válidos (rotación sin downtime: se prueba el segundo si el primero es rechazado). */
  clientSecrets: readonly string[];
  /** `basic` (client_secret_basic, por defecto) o `post`. */
  clientAuth?: 'basic' | 'post';
  audience?: string;
  /** Scope por defecto; una ruta puede pedir uno más específico (`route.scope`). */
  scope?: string;
  /** Segundos de margen antes del vencimiento para renovar (por defecto 30). */
  skewSeconds?: number;
}

export type ProxyAuthOptions =
  | { mode: 'none' }
  | { mode: 'session-token'; refresh?: SessionRefreshOptions }
  | ({ mode: 'token-exchange'; refresh?: SessionRefreshOptions } & TokenEndpointOptions)
  | ({ mode: 'client-credentials' } & TokenEndpointOptions)
  | { mode: 'mtls'; cert: string; key: string; ca?: string }
  | { mode: 'legacy-basic'; user: string; password: string };

export interface UpstreamAuthContext {
  session: StoredSession;
  /** Valor de la cookie de sesión (para refrescar). */
  sid: string;
  /** Scope M2M pedido por la ruta. */
  scope?: string | undefined;
}

export interface UpstreamAuth {
  readonly mode: UpstreamAuthMode;
  headers(ctx: UpstreamAuthContext): Promise<Record<string, string>>;
  /** Agente HTTPS con el certificado de cliente (solo `mtls`). */
  readonly agent?: Agent;
}

/** No se pudo obtener la credencial hacia el upstream. `sessionExpired` => 401 al usuario; si no, 502. */
export class UpstreamAuthError extends Error {
  constructor(
    message: string,
    readonly sessionExpired = false,
  ) {
    super(message);
    this.name = 'UpstreamAuthError';
  }
}

export interface UpstreamAuthDeps {
  fetch?: typeof fetch;
  now?: () => number;
  warn?: (message: string) => void;
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

const GRANT_EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange';
const TOKEN_TYPE_ACCESS = 'urn:ietf:params:oauth:token-type:access_token';
const MAX_CACHE = 5000;

class TokenCache {
  private readonly entries = new Map<string, CachedToken>();
  private readonly inflight = new Map<string, Promise<CachedToken>>();

  constructor(private readonly now: () => number) {}

  async get(key: string, skewMs: number, load: () => Promise<CachedToken>): Promise<string> {
    const hit = this.entries.get(key);
    if (hit && hit.expiresAt - skewMs > this.now()) return hit.token;
    // Una sola renovación en vuelo por clave: ráfagas de requests no multiplican las llamadas al IdP.
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = load()
        .then((value) => {
          if (this.entries.size >= MAX_CACHE)
            this.entries.delete(this.entries.keys().next().value as string);
          this.entries.set(key, value);
          return value;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    return (await pending).token;
  }
}

const sha = (text: string): string =>
  createHash('sha256').update(text).digest('base64url').slice(0, 22);

async function postToken(
  doFetch: typeof fetch,
  options: TokenEndpointOptions,
  secret: string,
  form: Record<string, string>,
): Promise<Response> {
  const body = new URLSearchParams(form);
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };
  if ((options.clientAuth ?? 'basic') === 'basic') {
    const credentials = `${encodeURIComponent(options.clientId)}:${encodeURIComponent(secret)}`;
    headers.Authorization = `Basic ${Buffer.from(credentials).toString('base64')}`;
  } else {
    body.set('client_id', options.clientId);
    body.set('client_secret', secret);
  }
  try {
    return await doFetch(options.tokenUrl, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new UpstreamAuthError('el endpoint de tokens no respondió');
  }
}

async function readToken(response: Response, now: () => number): Promise<CachedToken> {
  if (!response.ok)
    throw new UpstreamAuthError(`el endpoint de tokens respondió ${response.status}`);
  const data = (await response.json().catch(() => undefined)) as
    { access_token?: unknown; token_type?: unknown; expires_in?: unknown } | undefined;
  const bearer = typeof data?.token_type !== 'string' || data.token_type.toLowerCase() === 'bearer';
  if (typeof data?.access_token !== 'string' || !bearer)
    throw new UpstreamAuthError('respuesta de tokens inválida');
  const ttl = typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 60;
  return { token: data.access_token, expiresAt: now() + ttl * 1000 };
}

async function tokenRequest(
  doFetch: typeof fetch,
  now: () => number,
  options: TokenEndpointOptions,
  form: Record<string, string>,
): Promise<CachedToken> {
  let lastError = 'sin secretos configurados';
  for (const secret of options.clientSecrets) {
    const response = await postToken(doFetch, options, secret, form);
    if (response.status === 401 || response.status === 400) {
      // `invalid_client` con el primer secreto: puede ser la ventana de rotación; se prueba el siguiente.
      lastError = `el endpoint de tokens rechazó las credenciales (${response.status})`;
      continue;
    }
    return readToken(response, now);
  }
  throw new UpstreamAuthError(lastError);
}

type Deps = Required<UpstreamAuthDeps>;

/** Pide a auth-bff un access token nuevo para la sesión (ver `SessionRefreshOptions`). */
async function refreshSessionToken(
  deps: Deps,
  refresh: SessionRefreshOptions,
  sid: string,
): Promise<CachedToken> {
  let response: Response;
  try {
    response = await deps.fetch(refresh.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': refresh.apiKey },
      body: JSON.stringify({ sid }),
      redirect: 'error',
      signal: AbortSignal.timeout(refresh.timeoutMs ?? 5000),
    });
  } catch {
    throw new UpstreamAuthError('auth-bff no respondió al refresh');
  }
  if ([400, 401, 404].includes(response.status))
    throw new UpstreamAuthError('la sesión no se pudo refrescar', true);
  if (!response.ok) throw new UpstreamAuthError(`refresh respondió ${response.status}`);
  const data = (await response.json().catch(() => undefined)) as
    { accessToken?: unknown; accessTokenExpiresAt?: unknown } | undefined;
  if (typeof data?.accessToken !== 'string' || typeof data.accessTokenExpiresAt !== 'number') {
    throw new UpstreamAuthError('respuesta de refresh inválida');
  }
  return { token: data.accessToken, expiresAt: data.accessTokenExpiresAt };
}

/** Token de acceso de la sesión, refrescado vía auth-bff si venció. */
function sessionTokenSource(
  deps: Deps,
  refresh: SessionRefreshOptions | undefined,
  skewMs: number,
) {
  const cache = new TokenCache(deps.now);
  return async (ctx: UpstreamAuthContext): Promise<string> => {
    const { tokens } = ctx.session;
    if (tokens.accessToken && tokens.accessTokenExpiresAt - skewMs > deps.now())
      return tokens.accessToken;
    if (!refresh)
      throw new UpstreamAuthError(
        'el token de la sesión venció y no hay refresh configurado',
        true,
      );
    return cache.get(`s:${sha(ctx.sid)}`, skewMs, () =>
      refreshSessionToken(deps, refresh, ctx.sid),
    );
  };
}

type Mode<M extends UpstreamAuthMode> = Extract<ProxyAuthOptions, { mode: M }>;

function legacyBasic(options: Mode<'legacy-basic'>, deps: Deps): UpstreamAuth {
  deps.warn(
    'PROXY_AUTH_MODE=legacy-basic: credencial estática compartida; usar solo por compatibilidad (preferir client-credentials).',
  );
  const value = `Basic ${Buffer.from(`${options.user}:${options.password}`).toString('base64')}`;
  return { mode: 'legacy-basic', headers: () => Promise.resolve({ Authorization: value }) };
}

function mutualTls(options: Mode<'mtls'>): UpstreamAuth {
  return {
    mode: 'mtls',
    agent: new HttpsAgent({
      cert: options.cert,
      key: options.key,
      ...(options.ca ? { ca: options.ca } : {}),
      keepAlive: true,
    }),
    headers: () => Promise.resolve({}),
  };
}

function clientCredentials(options: Mode<'client-credentials'>, deps: Deps): UpstreamAuth {
  const cache = new TokenCache(deps.now);
  const skew = (options.skewSeconds ?? 30) * 1000;
  return {
    mode: 'client-credentials',
    headers: async (ctx) => {
      const scope = ctx.scope ?? options.scope;
      const key = `cc:${scope ?? ''}:${options.audience ?? ''}`;
      const token = await cache.get(key, skew, () =>
        tokenRequest(deps.fetch, deps.now, options, {
          grant_type: 'client_credentials',
          ...(scope ? { scope } : {}),
          ...(options.audience ? { audience: options.audience } : {}),
        }),
      );
      return { Authorization: `Bearer ${token}` };
    },
  };
}

function tokenExchange(options: Mode<'token-exchange'>, deps: Deps): UpstreamAuth {
  const cache = new TokenCache(deps.now);
  const skew = (options.skewSeconds ?? 30) * 1000;
  const sessionToken = sessionTokenSource(deps, options.refresh, skew);
  return {
    mode: 'token-exchange',
    headers: async (ctx) => {
      const subject = await sessionToken(ctx);
      const scope = ctx.scope ?? options.scope;
      const key = `tx:${sha(subject)}:${scope ?? ''}:${options.audience ?? ''}`;
      const token = await cache.get(key, skew, () =>
        tokenRequest(deps.fetch, deps.now, options, {
          grant_type: GRANT_EXCHANGE,
          subject_token: subject,
          subject_token_type: TOKEN_TYPE_ACCESS,
          requested_token_type: TOKEN_TYPE_ACCESS,
          ...(scope ? { scope } : {}),
          ...(options.audience ? { audience: options.audience } : {}),
        }),
      );
      return { Authorization: `Bearer ${token}` };
    },
  };
}

/** Construye la estrategia de autenticación hacia el upstream. */
export function createUpstreamAuth(
  options: ProxyAuthOptions,
  deps: UpstreamAuthDeps = {},
): UpstreamAuth {
  const d: Deps = {
    fetch: deps.fetch ?? fetch,
    now: deps.now ?? Date.now,
    warn: deps.warn ?? (() => undefined),
  };
  switch (options.mode) {
    case 'none':
      return { mode: 'none', headers: () => Promise.resolve({}) };
    case 'legacy-basic':
      return legacyBasic(options, d);
    case 'mtls':
      return mutualTls(options);
    case 'session-token': {
      const source = sessionTokenSource(d, options.refresh, 30_000);
      return {
        mode: 'session-token',
        headers: async (ctx) => ({ Authorization: `Bearer ${await source(ctx)}` }),
      };
    }
    case 'client-credentials':
      return clientCredentials(options, d);
    case 'token-exchange':
      return tokenExchange(options, d);
  }
}
