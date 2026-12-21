import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import https from 'node:https';
import { headerValue } from '../cookies.js';
import { PROBLEM_JSON, titleFor } from '../problem.js';
import { activeTraceContext, traceparentOf } from '../telemetry/trace-context.js';
import type { CompiledRoute } from './routes.js';

export type Request = IncomingMessage & { body?: unknown; ip?: string; originalUrl?: string };

export const FORWARD_HEADERS = [
  'accept',
  'accept-language',
  'content-type',
  'if-none-match',
  'if-match',
  'if-modified-since',
  'if-unmodified-since',
  'range',
  'idempotency-key',
];
const RESPONSE_HEADERS = [
  'content-type',
  'content-disposition',
  'etag',
  'last-modified',
  'content-range',
  'accept-ranges',
  'content-language',
];
const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;
const REQUEST_ID = /^[\w.-]{8,128}$/;
const JSON_CONTENT_TYPE = /^application\/(?:[\w.+-]+\+)?json\b/i;
const CONTROL = /\p{Cc}/u;
const PASS_THROUGH_4XX = new Set([400, 404, 409, 412, 422, 428]);
export const REDIRECTS = new Set([300, 301, 302, 303, 305, 307, 308]);
export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

export interface Rejection {
  status: number;
  /** Motivo interno (auditoría); al cliente solo llega el título del status (y `detail` si es seguro). */
  reason: string;
  detail?: string;
  headers?: Record<string, string>;
}

/** Corta el procesamiento con una respuesta de error ya decidida. */
export class Reject extends Error {
  constructor(readonly rejection: Rejection) {
    super(rejection.reason);
  }
}

export interface Trace {
  requestId: string;
  traceId: string;
  traceparent: string;
}

/**
 * Traza del request. Con OpenTelemetry activo usa el span activo (el `traceparent` hacia el upstream
 * cuelga de él y el traceId es el de la auditoría y de la aserción del actor); sin OTel, el
 * `traceparent` entrante o uno nuevo.
 */
export function traceOf(headers: IncomingHttpHeaders): Trace {
  const given = headerValue(headers['x-request-id']);
  const valid = given !== undefined && REQUEST_ID.test(given) ? given : undefined;
  const active = activeTraceContext();
  if (active)
    return {
      requestId: valid ?? active.traceId,
      traceId: active.traceId,
      traceparent: traceparentOf(active),
    };
  const incoming = TRACEPARENT.exec(headerValue(headers.traceparent) ?? '');
  const traceId = incoming?.[1] ?? randomBytes(16).toString('hex');
  return {
    requestId: valid ?? randomUUID(),
    traceId,
    traceparent: `00-${traceId}-${randomBytes(8).toString('hex')}-01`,
  };
}

export function writeProblem(
  res: ServerResponse,
  trace: Trace,
  rejection: Rejection,
  instance: string,
): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const body = JSON.stringify({
    type: 'about:blank',
    title: titleFor(rejection.status),
    status: rejection.status,
    ...(rejection.detail ? { detail: rejection.detail } : {}),
    instance,
    requestId: trace.requestId,
  });
  res.writeHead(rejection.status, {
    ...SECURITY_HEADERS,
    'Content-Type': PROBLEM_JSON,
    'X-Request-Id': trace.requestId,
    ...rejection.headers,
  });
  res.end(body);
}

export const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();

export function serviceKeyValid(
  keys: ReadonlyMap<string, string> | undefined,
  key: string | undefined,
): boolean {
  if (!key || !keys) return false;
  const digest = sha256(key);
  let ok = false;
  for (const hash of keys.values()) {
    const expected = Buffer.from(hash, 'hex');
    if (expected.length === digest.length && timingSafeEqual(digest, expected)) ok = true;
  }
  return ok;
}

export class RateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  constructor(private readonly limit: { max: number; windowMs: number }) {}

  allow(key: string, now: number): boolean {
    const current = this.windows.get(key);
    if (!current || now - current.start >= this.limit.windowMs) {
      if (this.windows.size > 10_000) this.windows.clear();
      this.windows.set(key, { start: now, count: 1 });
      return true;
    }
    current.count += 1;
    return current.count <= this.limit.max;
  }
}

const tooLarge = (): Reject => new Reject({ status: 413, reason: 'body-too-large' });

export async function readBody(req: Request, limit: number): Promise<Buffer | undefined> {
  if (Number(headerValue(req.headers['content-length']) ?? 0) > limit) throw tooLarge();
  // Si un parser global (Nest) ya consumió el stream, `req.body` trae el JSON ya parseado.
  if (req.body !== undefined && req.readableEnded) {
    const empty =
      req.body === null || (typeof req.body === 'object' && Object.keys(req.body).length === 0);
    if (empty) return undefined;
    const buffer = Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    if (buffer.length > limit) throw tooLarge();
    return buffer;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw tooLarge();
    chunks.push(chunk as Buffer);
  }
  return size === 0 ? undefined : Buffer.concat(chunks);
}

/** Aplica `bodyAllowlist`: rechaza (o descarta) los campos no declarados. Devuelve el cuerpo a reenviar. */
export function filterBody(
  route: CompiledRoute,
  body: Buffer | undefined,
  contentType: string | undefined,
): Buffer | undefined {
  const allowed = route.spec.bodyAllowlist;
  if (!allowed || body === undefined) return body;
  if (!JSON_CONTENT_TYPE.test(contentType ?? ''))
    throw new Reject({ status: 415, reason: 'content-type' });
  let data: unknown;
  try {
    data = JSON.parse(body.toString('utf8'));
  } catch {
    throw new Reject({ status: 400, reason: 'invalid-json' });
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Reject({ status: 400, reason: 'body-shape' });
  }
  const unknown = Object.keys(data).filter((key) => !allowed.includes(key));
  if (unknown.length > 0 && (route.spec.bodyMode ?? 'reject') === 'reject') {
    throw new Reject({
      status: 400,
      reason: `unknown-fields:${unknown.slice(0, 5).join(',')}`,
      detail: 'El cuerpo incluye campos no permitidos',
    });
  }
  return Buffer.from(
    JSON.stringify(
      Object.fromEntries(Object.entries(data).filter(([key]) => allowed.includes(key))),
    ),
  );
}

export function upstreamQuery(route: CompiledRoute, search: URLSearchParams): string {
  const allowed = route.spec.query;
  const out = new URLSearchParams();
  for (const [key, value] of search) {
    if (allowed && !allowed.includes(key)) continue;
    if (key.length > 128 || value.length > 2048 || CONTROL.test(value)) {
      throw new Reject({ status: 400, reason: 'invalid-query' });
    }
    out.append(key, value);
  }
  const text = out.toString();
  return text ? `?${text}` : '';
}

export interface UpstreamResult {
  status: number;
  headers: IncomingHttpHeaders;
  stream: IncomingMessage;
}

export interface UpstreamCall {
  method: string;
  headers: Record<string, string>;
  body: Buffer | undefined;
  timeoutMs: number;
  agent?: https.Agent | undefined;
}

export function callUpstream(url: URL, init: UpstreamCall): Promise<UpstreamResult> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(
      url,
      {
        method: init.method,
        headers: init.headers,
        ...(init.agent ? { agent: init.agent } : {}),
        timeout: init.timeoutMs,
      },
      (stream) => resolve({ status: stream.statusCode ?? 502, headers: stream.headers, stream }),
    );
    request.on('timeout', () =>
      request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })),
    );
    request.on('error', reject);
    request.end(init.body);
  });
}

async function problemDetail(result: UpstreamResult): Promise<string | undefined> {
  if (
    !PASS_THROUGH_4XX.has(result.status) ||
    !/json/i.test(headerValue(result.headers['content-type']) ?? '')
  ) {
    return undefined;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of result.stream) {
    size += (chunk as Buffer).length;
    if (size > 8192) break;
    chunks.push(chunk as Buffer);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { detail?: unknown };
    return typeof parsed.detail === 'string' ? parsed.detail.slice(0, 300) : undefined;
  } catch {
    return undefined;
  }
}

/** Error del upstream -> RFC 9457 sin detalles internos (solo el `detail` de un problem+json en 4xx de negocio). */
export async function mapUpstreamError(result: UpstreamResult): Promise<Rejection> {
  const { status } = result;
  const detail = await problemDetail(result);
  result.stream.destroy();
  if (PASS_THROUGH_4XX.has(status))
    return { status, reason: `upstream-${status}`, ...(detail ? { detail } : {}) };
  // 401 del upstream: credenciales M2M mal configuradas (no es culpa de la sesión del usuario) -> 502.
  if (status === 403 || status === 429) return { status, reason: `upstream-${status}` };
  return { status: status === 504 ? 504 : 502, reason: `upstream-${status}` };
}

export function pipeResponse(
  res: ServerResponse,
  result: UpstreamResult,
  trace: Trace,
  maxBytes: number,
): Promise<void> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {
      ...SECURITY_HEADERS,
      'X-Request-Id': trace.requestId,
    };
    for (const name of RESPONSE_HEADERS) {
      const value = headerValue(result.headers[name]);
      if (value !== undefined) headers[name] = value;
    }
    const length = headerValue(result.headers['content-length']);
    if (length !== undefined) headers['content-length'] = length;
    res.writeHead(result.status, headers);
    let size = 0;
    result.stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        result.stream.destroy();
        res.destroy();
        return;
      }
      res.write(chunk);
    });
    result.stream.on('end', () => {
      res.end();
      resolve();
    });
    result.stream.on('error', () => {
      res.destroy();
      resolve();
    });
  });
}

/** Solo los campos del cuerpo declarados en `auditFields`, truncados; nunca el cuerpo completo. */
export function auditedFields(
  route: CompiledRoute,
  body: Buffer | undefined,
): Record<string, string | number | boolean> {
  const declared = route.spec.auditFields;
  if (!declared || !body) return {};
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
  const entries: Array<[string, string | number | boolean]> = [];
  for (const field of declared) {
    const value = data[field];
    if (typeof value === 'string') entries.push([`body.${field}`, value.slice(0, 120)]);
    else if (typeof value === 'number' || typeof value === 'boolean')
      entries.push([`body.${field}`, value]);
  }
  return Object.fromEntries(entries);
}
