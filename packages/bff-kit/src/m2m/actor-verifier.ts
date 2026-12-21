import type { JWTPayload } from 'jose';
import {
  ACTOR_ALGS,
  ACTOR_ASSERTION_MAX_TTL,
  bodyHash,
  htuOf,
  isMutation,
  queryHash,
  type ActorAlg,
} from './common.js';
import { resolveKey, verifyJwt, type ResolvedKey, type VerifierKeys } from './keys.js';
import type { ReplayCache } from './replay-cache.js';

export type ActorRejectionCode =
  | 'missing'
  | 'malformed'
  | 'invalid-signature'
  | 'expired'
  | 'audience'
  | 'issuer'
  | 'replay'
  | 'htm'
  | 'htu'
  | 'body-hash'
  | 'query-hash'
  | 'claims';

/** La aserción no es aceptable. `code` es solo para auditar; nunca se muestra al cliente. */
export class ActorRejectedError extends Error {
  constructor(readonly code: ActorRejectionCode) {
    super(`aserción del actor rechazada: ${code}`);
    this.name = 'ActorRejectedError';
  }
}

export interface VerifiedActor {
  id: string;
  email?: string | undefined;
  permissions: string[];
  roles: string[];
  traceId?: string | undefined;
  jti: string;
  issuer: string;
  expiresAt: number;
}

export interface ActorVerifierOptions {
  /** `aud` esperado: el identificador de este core. */
  audience: string;
  /** `iss` esperado (el proxy). Recomendado. */
  issuer?: string;
  /** Claves públicas del proxy: JWKS local, URL del JWKS, o secreto compartido HS256. */
  keys: VerifierKeys;
  /** Algoritmos aceptados; por defecto según `keys` (HS256 solo con `secret`, el resto con JWKS). */
  algorithms?: readonly ActorAlg[];
  replay: ReplayCache;
  /** Tolerancia de reloj en segundos (por defecto 5). */
  clockToleranceSeconds?: number;
  /** Máxima distancia `exp - iat` aceptada (por defecto 60). */
  maxTtlSeconds?: number;
  /** Exige el hash del cuerpo en mutaciones (por defecto sí). */
  requireBodyHash?: boolean;
}

export interface ActorVerifyInput {
  assertion: string | undefined;
  method: string;
  /** URL pública con la que el proxy llamó a este core (con query si la hay). */
  url: string;
  body?: Uint8Array | string | undefined;
}

export interface ActorVerifier {
  verify(input: ActorVerifyInput): Promise<VerifiedActor>;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

function algorithmsFor(options: ActorVerifierOptions): ActorAlg[] {
  const shared = 'secret' in options.keys;
  const algorithms = [
    ...(options.algorithms ?? (shared ? (['HS256'] as const) : (['EdDSA', 'ES256'] as const))),
  ];
  if (algorithms.some((a) => !ACTOR_ALGS.includes(a)))
    throw new Error('algoritmo de aserción no soportado');
  if (shared && algorithms.some((a) => a !== 'HS256'))
    throw new Error('un secreto compartido solo sirve para HS256');
  if (!shared && algorithms.includes('HS256')) throw new Error('HS256 requiere keys.secret');
  return algorithms;
}

function joseCode(error: unknown): ActorRejectionCode {
  const { code, claim } = error as { code?: string; claim?: string };
  if (code === 'ERR_JWT_EXPIRED') return 'expired';
  if (code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
    if (claim === 'aud') return 'audience';
    return claim === 'iss' ? 'issuer' : 'claims';
  }
  const badSignature = [
    'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
    'ERR_JWKS_NO_MATCHING_KEY',
    'ERR_JOSE_ALG_NOT_ALLOWED',
  ];
  return badSignature.includes(code ?? '') ? 'invalid-signature' : 'malformed';
}

async function parseAssertion(
  assertion: string,
  key: ResolvedKey,
  options: ActorVerifierOptions,
  algorithms: ActorAlg[],
): Promise<JWTPayload> {
  try {
    return await verifyJwt(assertion, key, {
      audience: options.audience,
      ...(options.issuer ? { issuer: options.issuer } : {}),
      algorithms,
      clockTolerance: options.clockToleranceSeconds ?? 5,
      requiredClaims: ['exp', 'iat', 'jti', 'sub'],
    });
  } catch (error) {
    throw new ActorRejectedError(joseCode(error));
  }
}

function checkRequest(payload: JWTPayload, input: ActorVerifyInput, requireBody: boolean): void {
  if (typeof payload.htm !== 'string' || payload.htm !== input.method.toUpperCase())
    throw new ActorRejectedError('htm');
  if (typeof payload.htu !== 'string' || payload.htu !== htuOf(input.url))
    throw new ActorRejectedError('htu');
  const search = new URL(input.url).search.slice(1);
  if (search ? payload.qh !== queryHash(search) : payload.qh !== undefined)
    throw new ActorRejectedError('query-hash');
  if (requireBody && isMutation(input.method) && payload.bh !== bodyHash(input.body))
    throw new ActorRejectedError('body-hash');
}

function actorOf(payload: JWTPayload, maxTtl: number): VerifiedActor {
  const { exp, iat, jti, sub } = payload;
  const valid =
    typeof exp === 'number' &&
    typeof iat === 'number' &&
    typeof jti === 'string' &&
    typeof sub === 'string' &&
    sub !== '';
  if (!valid || exp - iat > maxTtl) throw new ActorRejectedError('claims');
  return {
    id: sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    permissions: strings(payload.perms),
    roles: strings(payload.roles),
    traceId: typeof payload.trace === 'string' ? payload.trace : undefined,
    jti,
    issuer: String(payload.iss ?? ''),
    expiresAt: exp * 1000,
  };
}

/** Verifica la aserción firmada del actor: firma, `aud`/`iss`, vigencia, `htm`/`htu`, hash del cuerpo y anti-replay. */
export function createActorVerifier(options: ActorVerifierOptions): ActorVerifier {
  const algorithms = algorithmsFor(options);
  const key = resolveKey(options.keys);
  const maxTtl = Math.min(
    options.maxTtlSeconds ?? ACTOR_ASSERTION_MAX_TTL,
    ACTOR_ASSERTION_MAX_TTL,
  );
  const tolerance = options.clockToleranceSeconds ?? 5;
  return {
    async verify(input) {
      if (!input.assertion) throw new ActorRejectedError('missing');
      const payload = await parseAssertion(input.assertion, key, options, algorithms);
      const actor = actorOf(payload, maxTtl);
      checkRequest(payload, input, options.requireBodyHash ?? true);
      // El `jti` se consume al final: una aserción con la request equivocada no "gasta" el identificador.
      const ttl = Math.max(
        1,
        Math.floor(actor.expiresAt / 1000) - Math.floor(Date.now() / 1000) + tolerance,
      );
      if (!(await options.replay.consume(actor.jti, ttl))) throw new ActorRejectedError('replay');
      return actor;
    },
  };
}
