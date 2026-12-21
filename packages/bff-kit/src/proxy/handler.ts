import { hasPermission, type Permission } from '@josepanz/konnectere-contracts';
import type { ServerResponse } from 'node:http';
import { maskIp, summarizeUserAgent } from '../audit/sanitize.js';
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from '../constants.js';
import { headerValue, parseCookies } from '../cookies.js';
import { isMutation } from '../m2m/common.js';
import type { StoredSession } from '../types.js';
import {
  FORWARD_HEADERS,
  REDIRECTS,
  RateLimiter,
  Reject,
  SECURITY_HEADERS,
  auditedFields,
  callUpstream,
  filterBody,
  mapUpstreamError,
  pipeResponse,
  readBody,
  serviceKeyValid,
  sha256,
  traceOf,
  upstreamQuery,
  writeProblem,
  type Rejection,
  type Request,
  type Trace,
  type UpstreamResult,
} from './http-util.js';
import { buildUpstreamPath, matchRoute, type CompiledRoute } from './routes.js';
import type { ProxyHandler, ProxyHandlerOptions, ProxyLimits } from './handler-types.js';
import { UpstreamAuthError } from './upstream-auth.js';
import { timingSafeEqual } from 'node:crypto';

export type { ProxyHandler, ProxyHandlerOptions, ProxyLimits } from './handler-types.js';

/** Estado de una request en curso. */
interface Call {
  req: Request;
  res: ServerResponse;
  trace: Trace;
  method: string;
  url: URL;
  started: number;
  resource: string;
  session?: StoredSession;
  sid?: string;
  route?: CompiledRoute;
}

interface Target {
  url: URL;
  params: Record<string, string>;
}

type AuditCode = 'PROXY_REQUEST_DENIED' | 'PROXY_MUTATION' | 'PROXY_UPSTREAM_ERROR';
type AuditDetail = Record<string, string | number | boolean>;

const RETRY_STATUS = new Set([502, 503, 504]);

/** Cookies de sesión y CSRF (por defecto `knx_sid`/`knx_csrf`; `ProxyModule` pasa las de `COOKIE_PREFIX`). */
function cookieNamesOf(options: ProxyHandlerOptions): [string, string] {
  return [options.cookieName ?? SESSION_COOKIE, options.csrfCookieName ?? CSRF_COOKIE];
}

class ProxyEngine {
  private readonly base: URL;
  private readonly cookieName: string;
  private readonly csrfCookieName: string;
  private readonly limits: Required<Omit<ProxyLimits, 'rateLimit'>>;
  private readonly limiter: RateLimiter;
  private readonly ipLimiter: RateLimiter;

  constructor(private readonly options: ProxyHandlerOptions) {
    this.base = new URL(options.upstream);
    if (
      !['http:', 'https:'].includes(this.base.protocol) ||
      this.base.username ||
      this.base.password
    ) {
      throw new Error('upstream debe ser una URL http(s) sin credenciales');
    }
    [this.cookieName, this.csrfCookieName] = cookieNamesOf(options);
    this.limits = {
      maxBodyBytes: options.limits?.maxBodyBytes ?? 1_048_576,
      maxResponseBytes: options.limits?.maxResponseBytes ?? 26_214_400,
      timeoutMs: options.limits?.timeoutMs ?? 10_000,
      retries: options.limits?.retries ?? 1,
    };
    const rate = options.limits?.rateLimit ?? { max: 300, windowMs: 60_000 };
    this.limiter = new RateLimiter(rate);
    this.ipLimiter = new RateLimiter({ max: rate.max * 5, windowMs: rate.windowMs });
  }

  readonly handle: ProxyHandler = async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', 'http://proxy.invalid');
    const call: Call = {
      req,
      res,
      trace: traceOf(req.headers),
      method,
      url,
      started: Date.now(),
      resource: `${method} ${url.pathname}`,
    };
    try {
      await this.dispatch(call);
    } catch (error) {
      this.fail(call, error);
    }
  };

  private async dispatch(call: Call): Promise<void> {
    if (this.serveSpecial(call)) return;
    this.rateLimitIp(call);
    await this.authenticate(call);
    this.rateLimitSession(call);
    const target = this.route(call);
    this.csrf(call);
    this.authorize(call);
    call.res.setHeader('X-Request-Id', call.trace.requestId);
    await this.forward(call, target);
  }

  // ---------------------------------------------------------------- rutas internas

  /** `/internal/routes` (M2M) y el JWKS público de la aserción. Devuelve `true` si respondió. */
  private serveSpecial(call: Call): boolean {
    const { res, url, method, trace } = call;
    if (method !== 'GET') return false;
    if (url.pathname === '/internal/routes') {
      if (!serviceKeyValid(this.options.serviceKeys, headerValue(call.req.headers['x-api-key']))) {
        throw new Reject({ status: 401, reason: 'service-key' });
      }
      const routes = this.options.routes.flatMap((r) =>
        r.methods.map((m) => ({
          method: m,
          path: r.spec.path,
          permissions: r.permissions,
          scope: r.spec.scope ?? null,
          bodyAllowlist: r.spec.bodyAllowlist ?? null,
        })),
      );
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json',
        'X-Request-Id': trace.requestId,
      });
      res.end(JSON.stringify({ upstream: this.base.origin, routes }));
      return true;
    }
    if (url.pathname === '/.well-known/jwks.json' && this.options.assertion) {
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=300',
      });
      res.end(JSON.stringify(this.options.assertion.publicJwks()));
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- controles previos al reenvío

  private clientIp(call: Call): string {
    return call.req.ip ?? call.req.socket.remoteAddress ?? '';
  }

  private rateLimitIp(call: Call): void {
    if (!this.ipLimiter.allow(`ip:${this.clientIp(call)}`, call.started)) {
      throw new Reject({ status: 429, reason: 'rate-limit-ip', headers: { 'Retry-After': '60' } });
    }
  }

  private async authenticate(call: Call): Promise<void> {
    const sid = parseCookies(call.req.headers.cookie)[this.cookieName];
    if (!sid) throw new Reject({ status: 401, reason: 'no-session' });
    const session = await this.options.store.get(sid);
    if (!session) throw new Reject({ status: 401, reason: 'invalid-session' });
    call.sid = sid;
    call.session = session;
  }

  private rateLimitSession(call: Call): void {
    if (!this.limiter.allow(`sid:${sha256(call.sid ?? '').toString('base64url')}`, call.started)) {
      throw new Reject({ status: 429, reason: 'rate-limit', headers: { 'Retry-After': '60' } });
    }
  }

  private route(call: Call): Target {
    const match = matchRoute(this.options.routes, call.method, call.url.pathname);
    switch (match.kind) {
      case 'bad-path':
        throw new Reject({ status: 400, reason: 'bad-path' });
      case 'bad-param':
        throw new Reject({
          status: 400,
          reason: `bad-param:${match.name}`,
          detail: 'Parámetro de ruta inválido',
        });
      case 'not-found':
        throw new Reject({ status: 404, reason: 'route-not-declared' });
      case 'method-not-allowed':
        throw new Reject({
          status: 405,
          reason: 'method-not-allowed',
          headers: { Allow: match.allow.join(', ') },
        });
      case 'match':
        break;
    }
    call.route = match.route;
    call.resource = `${call.method} ${match.route.spec.path}`;
    const path = buildUpstreamPath(match.route, match.params, match.rest);
    const url = new URL(`${path}${upstreamQuery(match.route, call.url.searchParams)}`, this.base);
    // El esquema, host y puerto salen siempre de la configuración: la ruta solo aporta el path.
    if (url.origin !== this.base.origin) throw new Reject({ status: 400, reason: 'ssrf-guard' });
    return { url, params: match.params };
  }

  private csrf(call: Call): void {
    if (!isMutation(call.method)) return;
    const cookie = parseCookies(call.req.headers.cookie)[this.csrfCookieName];
    const header = headerValue(call.req.headers[CSRF_HEADER]);
    const a = Buffer.from(cookie ?? '');
    const b = Buffer.from(header ?? '');
    if (!cookie || !header || a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Reject({ status: 403, reason: 'csrf' });
    }
  }

  private authorize(call: Call): void {
    const route = call.route as CompiledRoute;
    const session = call.session as StoredSession;
    if (route.permissions.length === 0) return;
    if (
      !hasPermission(session.permissions, route.permissions as readonly Permission[], route.mode)
    ) {
      throw new Reject({ status: 403, reason: 'authz' });
    }
  }

  // ---------------------------------------------------------------- reenvío

  private async upstreamHeaders(
    call: Call,
    target: Target,
    body: Buffer | undefined,
  ): Promise<Record<string, string>> {
    const { req, trace } = call;
    const route = call.route as CompiledRoute;
    const session = call.session as StoredSession;
    const headers: Record<string, string> = {};
    for (const name of FORWARD_HEADERS) {
      const value = headerValue(req.headers[name]);
      if (value !== undefined && !/[\r\n]/.test(value)) headers[name] = value;
    }
    headers['user-agent'] = 'konnectere-proxy';
    headers['x-request-id'] = trace.requestId;
    headers.traceparent = trace.traceparent;
    headers['x-forwarded-for'] = this.clientIp(call) || 'unknown';
    if (body) headers['content-length'] = String(body.length);
    Object.assign(
      headers,
      await this.options.auth.headers({
        session,
        sid: call.sid as string,
        scope: route.spec.scope,
      }),
    );
    if (this.options.assertion) {
      headers['x-actor-assertion'] = await this.options.assertion.sign({
        actor: {
          id: session.userId,
          email: session.email,
          permissions: session.permissions,
          roles: session.roles,
        },
        method: call.method,
        url: target.url.toString(),
        body,
        traceId: trace.traceId,
      });
    }
    return headers;
  }

  /** Un intento contra el upstream. `undefined` = reintentar (fallo de red o 502/503/504 y quedan intentos). */
  private async attempt(
    call: Call,
    target: Target,
    body: Buffer | undefined,
    retriesLeft: boolean,
  ): Promise<UpstreamResult | undefined> {
    const route = call.route as CompiledRoute;
    const headers = await this.upstreamHeaders(call, target, body);
    let result: UpstreamResult;
    try {
      result = await callUpstream(target.url, {
        method: call.method,
        headers,
        body,
        timeoutMs: route.spec.timeoutMs ?? this.limits.timeoutMs,
        agent: this.options.auth.agent,
      });
    } catch (error) {
      if (retriesLeft) return undefined;
      const timeout = (error as { code?: string }).code === 'ETIMEDOUT';
      throw new Reject({
        status: timeout ? 504 : 502,
        reason: timeout ? 'upstream-timeout' : 'upstream-unreachable',
      });
    }
    if (RETRY_STATUS.has(result.status) && retriesLeft) {
      result.stream.destroy();
      return undefined;
    }
    if (REDIRECTS.has(result.status)) {
      result.stream.destroy();
      throw new Reject({ status: 502, reason: 'upstream-redirect' });
    }
    if (result.status >= 400) throw new Reject(await mapUpstreamError(result));
    return result;
  }

  /** Intenta hasta `1 + retries` veces; el último intento siempre devuelve resultado o lanza. */
  private async attemptAll(
    call: Call,
    target: Target,
    body: Buffer | undefined,
    retries: number,
  ): Promise<UpstreamResult> {
    for (let attempt = 1; ; attempt += 1) {
      const result = await this.attempt(call, target, body, attempt <= retries);
      if (result) return result;
    }
  }

  private async forward(call: Call, target: Target): Promise<void> {
    const route = call.route as CompiledRoute;
    const mutation = isMutation(call.method);
    const raw = mutation
      ? await readBody(call.req, route.maxBodyBytes ?? this.limits.maxBodyBytes)
      : undefined;
    const body = filterBody(route, raw, headerValue(call.req.headers['content-type']));
    const idempotent =
      call.method === 'GET' || call.method === 'HEAD' || route.spec.idempotent === true;
    const retries = idempotent ? this.limits.retries : 0;
    const result = await this.attemptAll(call, target, body, retries);
    await pipeResponse(call.res, result, call.trace, this.limits.maxResponseBytes);
    if (mutation) {
      this.emit('PROXY_MUTATION', 'success', call, {
        method: call.method,
        route: route.spec.path,
        status: result.status,
        durationMs: Date.now() - call.started,
        ...auditedFields(route, body),
      });
    }
  }

  // ---------------------------------------------------------------- errores y auditoría

  private fail(call: Call, error: unknown): void {
    const rejection = this.rejectionOf(error);
    const upstream = rejection.status >= 500 || rejection.reason.startsWith('upstream-');
    if (upstream) {
      const cause =
        error instanceof Error && !(error instanceof Reject) ? ` (${error.message})` : '';
      this.options.log?.error(
        `[${call.trace.requestId}] ${call.resource}: ${rejection.reason}${cause}`,
      );
      this.emit('PROXY_UPSTREAM_ERROR', 'failure', call, {
        method: call.method,
        status: rejection.status,
        reason: rejection.reason,
        durationMs: Date.now() - call.started,
      });
    } else {
      this.emit('PROXY_REQUEST_DENIED', 'denied', call, {
        method: call.method,
        status: rejection.status,
        reason: rejection.reason,
        ...(call.route ? { required: call.route.permissions.join(',') } : {}),
      });
    }
    writeProblem(call.res, call.trace, rejection, call.url.pathname);
  }

  private rejectionOf(error: unknown): Rejection {
    if (error instanceof Reject) return error.rejection;
    if (error instanceof UpstreamAuthError) {
      return error.sessionExpired
        ? { status: 401, reason: 'session-expired' }
        : { status: 502, reason: 'upstream-auth' };
    }
    return { status: 500, reason: 'internal' };
  }

  private emit(
    code: AuditCode,
    outcome: 'success' | 'denied' | 'failure',
    call: Call,
    detail: AuditDetail,
  ): void {
    const sink = this.options.audit;
    if (!sink) return;
    try {
      const pending = sink.emit({
        code,
        outcome,
        actor: call.session ? `user:${call.session.userId}` : 'anonymous',
        resource: call.resource.slice(0, 200),
        module: this.options.module,
        traceId: call.trace.traceId,
        ip: maskIp(this.clientIp(call)),
        userAgent: summarizeUserAgent(headerValue(call.req.headers['user-agent'])),
        detail: {
          ...detail,
          requestId: call.trace.requestId,
          ...(this.options.clientId ? { client: this.options.clientId } : {}),
        },
      });
      void Promise.resolve(pending).catch(() => undefined);
    } catch {
      // La auditoría nunca rompe la respuesta.
    }
  }
}

/** Crea el handler HTTP (Express/Node) del proxy: sesión, CSRF, permisos por ruta, validación y reenvío seguro. */
export function createProxyHandler(options: ProxyHandlerOptions): ProxyHandler {
  return new ProxyEngine(options).handle;
}
