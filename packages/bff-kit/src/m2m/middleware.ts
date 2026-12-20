import { ACTOR_ASSERTION_HEADER, isMutation } from './common.js';
import {
  ClientRejectedError,
  type ClientIdentity,
  type ClientTokenVerifier,
} from './client-verifier.js';
import { ActorRejectedError, type ActorVerifier, type VerifiedActor } from './actor-verifier.js';

const PROBLEM_JSON = 'application/problem+json';

/** Request de Express/Node con lo que añade el middleware. */
export interface M2mRequest {
  method: string;
  originalUrl?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  /** Cuerpo crudo (recomendado): `express.json({ verify: (req, _res, buf) => { req.rawBody = buf } })`. */
  rawBody?: Uint8Array | string;
  body?: unknown;
  actor?: VerifiedActor;
  client?: ClientIdentity;
}

interface ResponseLike {
  status(code: number): ResponseLike;
  setHeader(name: string, value: string): unknown;
  end(body?: string): unknown;
}

export interface M2mRejection {
  kind: 'actor' | 'client';
  /** Código interno (para auditar): nunca se devuelve al cliente. */
  code: string;
  clientId?: string | undefined;
  method: string;
  path: string;
  status: number;
}

export interface M2mMiddlewareOptions {
  /** Verificador del token del cliente (scope/audience). Si se omite, solo se valida la aserción. */
  client?: ClientTokenVerifier;
  actor: ActorVerifier;
  /** Scopes del cliente requeridos para esta request. */
  requiredScopes?: readonly string[] | ((req: M2mRequest) => readonly string[]);
  /** URL pública del core tal como la llama el proxy (`https://core.example.test`); se le agrega el path de la request. */
  baseUrl: string;
  /** Hook de auditoría (`M2M_ACTOR_REJECTED`): recibe el rechazo con el cliente y la ruta. */
  onRejected?: (rejection: M2mRejection, req: M2mRequest) => void | Promise<void>;
}

function bodyOf(req: M2mRequest): Uint8Array | string | undefined {
  if (req.rawBody !== undefined) return req.rawBody;
  const { body } = req;
  if (typeof body === 'string' || body instanceof Uint8Array) return body;
  const empty =
    body === undefined ||
    body === null ||
    (typeof body === 'object' && Object.keys(body).length === 0);
  return empty ? undefined : JSON.stringify(body);
}

function problem(res: ResponseLike, status: number, title: string): void {
  res.status(status).setHeader('Content-Type', PROBLEM_JSON);
  res.end(JSON.stringify({ type: 'about:blank', title, status }));
}

/** Los headers de actor planos nunca se leen: se eliminan antes de cualquier otro handler. */
function scrubPlainActorHeaders(req: M2mRequest): void {
  for (const name of Object.keys(req.headers)) {
    const plain = name.startsWith('x-actor-') || name.startsWith('x-user-');
    if (plain && name !== ACTOR_ASSERTION_HEADER) Reflect.deleteProperty(req.headers, name);
  }
}

async function authenticateClient(req: M2mRequest, options: M2mMiddlewareOptions): Promise<void> {
  if (!options.client) return;
  req.client = await options.client.verify(req.headers.authorization);
  const scopes = options.requiredScopes;
  options.client.requireScopes(
    req.client,
    typeof scopes === 'function' ? scopes(req) : (scopes ?? []),
  );
}

async function authenticateActor(
  req: M2mRequest,
  options: M2mMiddlewareOptions,
  url: string,
): Promise<void> {
  const header = req.headers[ACTOR_ASSERTION_HEADER];
  req.actor = await options.actor.verify({
    assertion: Array.isArray(header) ? header[0] : header,
    method: req.method,
    url,
    body: isMutation(req.method) ? bodyOf(req) : undefined,
  });
}

/**
 * Middleware para el core (Express o NestJS con `consumer.apply(...)`): exige token del cliente + aserción del actor y deja
 * `req.client` y `req.actor`. Los headers de actor planos (`x-actor-*`, `x-user-*`) se eliminan: nunca se leen.
 */
export function m2mMiddleware(options: M2mMiddlewareOptions) {
  let base = options.baseUrl;
  while (base.endsWith('/')) base = base.slice(0, -1);
  return async (
    req: M2mRequest,
    res: ResponseLike,
    next: (error?: unknown) => void,
  ): Promise<void> => {
    scrubPlainActorHeaders(req);
    const target = req.originalUrl ?? req.url ?? '/';
    const reject = async (
      kind: M2mRejection['kind'],
      code: string,
      status: number,
    ): Promise<void> => {
      const rejection = {
        kind,
        code,
        status,
        method: req.method,
        path: target.split('?')[0] ?? '/',
        clientId: req.client?.clientId,
      };
      try {
        await options.onRejected?.(rejection, req);
      } catch {
        // La auditoría no puede cambiar la respuesta.
      }
      problem(res, status, status === 403 ? 'Acceso denegado' : 'No autenticado');
    };
    try {
      await authenticateClient(req, options);
    } catch (error) {
      if (error instanceof ClientRejectedError) return reject('client', error.reason, error.status);
      return next(error);
    }
    try {
      await authenticateActor(req, options, `${base}${target}`);
    } catch (error) {
      if (error instanceof ActorRejectedError) return reject('actor', error.code, 401);
      return next(error);
    }
    next();
  };
}
