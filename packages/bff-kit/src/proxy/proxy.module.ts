import { readFileSync } from 'node:fs';
import { Inject, Module, type DynamicModule, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { AUDIT_EVENT_SINK } from '../audit/types.js';
import type { AuditEventSink } from '../audit/audit-events.js';
import { SESSION_OPTIONS } from '../constants.js';
import { cookieNames } from '../cookie-config.js';
import type { SessionModuleOptions } from '../session.module.js';
import { parseServiceApiKeys } from '../service-auth.guard.js';
import { SessionStore } from '../session.store.js';
import { ACTOR_ALGS, type ActorAlg } from '../m2m/common.js';
import { ActorAssertionSigner, type ActorAssertionConfig } from './actor-assertion.js';
import { LogAuditEventSink } from './log-audit-sink.js';
import { createProxyHandler, type ProxyHandler, type ProxyLimits } from './handler.js';
import { compileRoutes, parseRoutes, type ProxyRouteSpec } from './routes.js';
import {
  createUpstreamAuth,
  type ProxyAuthOptions,
  type SessionRefreshOptions,
  type TokenEndpointOptions,
} from './upstream-auth.js';

export const PROXY_OPTIONS = Symbol('KONNECTERE_PROXY_OPTIONS');
export const PROXY_HANDLER = Symbol('KONNECTERE_PROXY_HANDLER');

export interface ProxyModuleOptions {
  /** URL base fija del core (`https://core.example.test`). */
  upstream: string;
  /** Rutas declaradas: contenido/lista, o la ruta de `proxy-routes.yaml`/JSON. Lo no declarado es 404. */
  routes: string | readonly ProxyRouteSpec[];
  auth: ProxyAuthOptions;
  /** Aserción firmada del actor (recomendada salvo `session-token`/`token-exchange`). */
  actorAssertion?: ActorAssertionConfig;
  /** Dónde se monta (con prefijo global: `/api/orders/v1`); por defecto `/`. */
  mountPath?: string;
  module?: string;
  clientId?: string;
  limits?: ProxyLimits;
  /** `id:sha256hex[,...]` de las API keys que pueden leer `/internal/routes` (por defecto `SERVICE_API_KEYS`). */
  serviceKeys?: string;
}

function loadRoutes(source: string | readonly ProxyRouteSpec[]): ProxyRouteSpec[] {
  if (typeof source !== 'string') return [...source];
  const trimmed = source.trim();
  const text =
    trimmed.startsWith('[') || trimmed.startsWith('{') || source.includes('\n')
      ? source
      : readFileSync(source, 'utf8');
  return parseRoutes(text);
}

/**
 * BFF proxy hacia una API existente, sin base de datos propia. Requiere `SessionModule` (sesión en Redis/JWT) y,
 * opcionalmente, `DataAuditModule` (el sink de auditoría). Se monta sobre Express: `app.use(mountPath, handler)`.
 *
 * Seguridad (ver `docs/guide/bff-proxy.md`): sesión + CSRF + permiso por ruta (deny-by-default), params validados,
 * credencial M2M corta y aserción firmada del actor, headers sensibles filtrados, límites y auditoría.
 */
@Module({})
export class ProxyModule implements OnModuleInit {
  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @Inject(PROXY_OPTIONS) private readonly options: ProxyModuleOptions,
    @Inject(PROXY_HANDLER) private readonly handler: ProxyHandler,
  ) {}

  static forRoot(options: ProxyModuleOptions): DynamicModule {
    // Falla al arrancar (no en la primera request) si las rutas o la configuración son inválidas.
    const routes = compileRoutes(loadRoutes(options.routes), {
      warn: (m) => console.warn(`[proxy] ${m}`),
    });
    return {
      module: ProxyModule,
      providers: [
        { provide: PROXY_OPTIONS, useValue: options },
        {
          provide: PROXY_HANDLER,
          inject: [SessionStore, SESSION_OPTIONS, { token: AUDIT_EVENT_SINK, optional: true }],
          useFactory: (
            store: SessionStore,
            session: SessionModuleOptions,
            audit?: AuditEventSink,
          ): ProxyHandler => {
            const names = cookieNames(session.cookies);
            return createProxyHandler({
              upstream: options.upstream,
              routes,
              auth: createUpstreamAuth(options.auth, { warn: (m) => console.warn(`[proxy] ${m}`) }),
              store,
              cookieName: session.cookieName ?? names.session,
              csrfCookieName: names.csrf,
              ...(session.origins ? { origins: session.origins } : {}),
              ...(options.actorAssertion
                ? { assertion: new ActorAssertionSigner(options.actorAssertion) }
                : {}),
              audit: audit ?? new LogAuditEventSink(),
              ...(options.module ? { module: options.module } : {}),
              ...(options.clientId ? { clientId: options.clientId } : {}),
              ...(options.limits ? { limits: options.limits } : {}),
              serviceKeys: parseServiceApiKeys(options.serviceKeys ?? process.env.SERVICE_API_KEYS),
              log: console,
            });
          },
        },
      ],
      exports: [PROXY_HANDLER],
    };
  }

  onModuleInit(): void {
    const app = this.adapterHost.httpAdapter.getInstance() as {
      use?: (path: string, handler: ProxyHandler) => void;
    };
    if (typeof app.use !== 'function')
      throw new Error('ProxyModule requiere el adaptador Express (NestExpressApplication)');
    app.use(this.options.mountPath ?? '/', this.handler);
  }
}

// ---------------------------------------------------------------- configuración por variables de entorno

type Env = Record<string, string | undefined>;
type ReadFile = (path: string) => string;

/** `NAME` o, si no existe, el contenido del archivo `NAME_FILE` (Secret montado en k8s). */
function secret(env: Env, name: string, read: (path: string) => string): string | undefined {
  if (env[name]) return env[name];
  const file = env[`${name}_FILE`];
  return file ? read(file).trim() : undefined;
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} es obligatoria`);
  return value;
}

function actorAssertionFromEnv(
  env: Env,
  read: (path: string) => string,
): ActorAssertionConfig | undefined {
  const alg = env.PROXY_ACTOR_ASSERTION_ALG as ActorAlg | undefined;
  if (!alg) return undefined;
  if (!ACTOR_ALGS.includes(alg))
    throw new Error(`PROXY_ACTOR_ASSERTION_ALG inválido: ${alg} (${ACTOR_ALGS.join('|')})`);
  const key = secret(
    env,
    alg === 'HS256' ? 'PROXY_ACTOR_ASSERTION_SECRET' : 'PROXY_ACTOR_ASSERTION_PRIVATE_KEY',
    read,
  );
  if (!key)
    throw new Error(
      `PROXY_ACTOR_ASSERTION_${alg === 'HS256' ? 'SECRET' : 'PRIVATE_KEY'} es obligatoria con la aserción activa`,
    );
  return {
    alg,
    key,
    ...(env.PROXY_ACTOR_ASSERTION_KID ? { kid: env.PROXY_ACTOR_ASSERTION_KID } : {}),
    issuer: env.PROXY_ACTOR_ASSERTION_ISSUER ?? env.M2M_CLIENT_ID ?? 'proxy',
    audience: required(env, 'PROXY_ACTOR_ASSERTION_AUDIENCE'),
    ...(env.PROXY_ACTOR_ASSERTION_TTL_SECONDS
      ? { ttlSeconds: Number(env.PROXY_ACTOR_ASSERTION_TTL_SECONDS) }
      : {}),
  };
}

function refreshFromEnv(env: Env): SessionRefreshOptions | undefined {
  return env.PROXY_AUTH_BFF_URL
    ? { url: env.PROXY_AUTH_BFF_URL, apiKey: required(env, 'PROXY_AUTH_BFF_API_KEY') }
    : undefined;
}

function tokenEndpointFromEnv(env: Env, read: ReadFile): TokenEndpointOptions {
  const clientSecrets = [
    secret(env, 'M2M_CLIENT_SECRET', read),
    secret(env, 'M2M_CLIENT_SECRET_PREVIOUS', read),
  ].filter((s): s is string => Boolean(s));
  if (clientSecrets.length === 0) throw new Error('M2M_CLIENT_SECRET (o _FILE) es obligatoria');
  return {
    tokenUrl: required(env, 'M2M_TOKEN_URL'),
    clientId: required(env, 'M2M_CLIENT_ID'),
    clientSecrets,
    ...(env.M2M_AUDIENCE ? { audience: env.M2M_AUDIENCE } : {}),
    ...(env.M2M_SCOPE ? { scope: env.M2M_SCOPE } : {}),
    ...(env.M2M_CLIENT_AUTH === 'post' ? { clientAuth: 'post' as const } : {}),
  };
}

function fileOrValue(env: Env, name: string, read: ReadFile): string {
  return secret(env, name, read) ?? required(env, `${name}_FILE`);
}

function authFromEnv(env: Env, read: ReadFile): ProxyAuthOptions {
  const mode = env.PROXY_AUTH_MODE ?? 'client-credentials';
  const refresh = refreshFromEnv(env);
  switch (mode) {
    case 'none':
      return { mode };
    case 'session-token':
      return { mode, ...(refresh ? { refresh } : {}) };
    case 'client-credentials':
      return { mode, ...tokenEndpointFromEnv(env, read) };
    case 'token-exchange':
      return { mode, ...tokenEndpointFromEnv(env, read), ...(refresh ? { refresh } : {}) };
    case 'mtls':
      return {
        mode,
        cert: fileOrValue(env, 'M2M_MTLS_CERT', read),
        key: fileOrValue(env, 'M2M_MTLS_KEY', read),
      };
    case 'legacy-basic':
      return {
        mode,
        user: required(env, 'M2M_BASIC_USER'),
        password: fileOrValue(env, 'M2M_BASIC_PASSWORD', read),
      };
    default:
      throw new Error(
        `PROXY_AUTH_MODE inválido: ${mode} (none|session-token|token-exchange|client-credentials|mtls|legacy-basic)`,
      );
  }
}

/**
 * Opciones del proxy desde variables de entorno: `PROXY_UPSTREAM_URL`, `PROXY_ROUTES_FILE` (por defecto
 * `proxy-routes.yaml`), `PROXY_AUTH_MODE`, `M2M_*`, `PROXY_AUTH_BFF_URL`/`_API_KEY`, `PROXY_ACTOR_ASSERTION_*`,
 * `PROXY_MOUNT_PATH`, `PROXY_MODULE`, `PROXY_TIMEOUT_MS`, `PROXY_MAX_BODY_BYTES`, `PROXY_RATE_LIMIT_PER_MINUTE`.
 * Todo secreto admite la variante `<NOMBRE>_FILE`.
 */
export function proxyOptionsFromEnv(
  env: Env = process.env,
  read: (path: string) => string = (p) => readFileSync(p, 'utf8'),
): ProxyModuleOptions {
  const limits: ProxyLimits = {
    ...(env.PROXY_TIMEOUT_MS ? { timeoutMs: Number(env.PROXY_TIMEOUT_MS) } : {}),
    ...(env.PROXY_MAX_BODY_BYTES ? { maxBodyBytes: Number(env.PROXY_MAX_BODY_BYTES) } : {}),
    ...(env.PROXY_RATE_LIMIT_PER_MINUTE
      ? { rateLimit: { max: Number(env.PROXY_RATE_LIMIT_PER_MINUTE), windowMs: 60_000 } }
      : {}),
  };
  const upstream = required(env, 'PROXY_UPSTREAM_URL');
  const actorAssertion = actorAssertionFromEnv(env, read);
  const auth = authFromEnv(env, read);
  return {
    upstream,
    routes: env.PROXY_ROUTES_FILE ?? 'proxy-routes.yaml',
    auth,
    ...(actorAssertion ? { actorAssertion } : {}),
    ...(env.PROXY_MOUNT_PATH ? { mountPath: env.PROXY_MOUNT_PATH } : {}),
    ...(env.PROXY_MODULE ? { module: env.PROXY_MODULE } : {}),
    ...('clientId' in auth ? { clientId: auth.clientId } : {}),
    ...(Object.keys(limits).length > 0 ? { limits } : {}),
  };
}
