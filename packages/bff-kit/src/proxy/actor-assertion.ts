import {
  createPrivateKey,
  createPublicKey,
  createSecretKey,
  randomUUID,
  type KeyObject,
} from 'node:crypto';
import { SignJWT, type JWK } from 'jose';
import {
  ACTOR_ALGS,
  ACTOR_ASSERTION_MAX_TTL,
  bodyHash,
  htuOf,
  isMutation,
  queryHash,
  type ActorAlg,
} from '../m2m/common.js';

export interface ActorAssertionConfig {
  alg: ActorAlg;
  /** EdDSA/ES256: clave privada PEM (PKCS#8) o JWK en JSON. HS256: secreto compartido. */
  key: string;
  /** Identificador de la clave (header `kid`; también en el JWKS). */
  kid?: string;
  /** `iss`: identificador de este proxy. */
  issuer: string;
  /** `aud`: identificador del core. */
  audience: string;
  /** Vida de la aserción en segundos (1..60; por defecto 30). */
  ttlSeconds?: number;
}

export interface ActorInfo {
  id: string;
  email?: string | undefined;
  permissions?: readonly string[];
  roles?: readonly string[];
}

export interface AssertionRequest {
  actor: ActorInfo;
  method: string;
  /** URL completa del upstream (con query si la hay). */
  url: string;
  body?: Uint8Array | string | undefined;
  traceId: string;
}

function importKey(config: ActorAssertionConfig): KeyObject {
  if (config.alg === 'HS256') {
    if (Buffer.byteLength(config.key) < 32)
      throw new Error('la aserción HS256 requiere un secreto de al menos 32 bytes');
    return createSecretKey(Buffer.from(config.key));
  }
  const text = config.key.trim();
  const pem = text.replaceAll('\\n', '\n');
  try {
    return text.startsWith('{')
      ? createPrivateKey({ key: JSON.parse(text) as JWK, format: 'jwk' })
      : createPrivateKey(pem);
  } catch (error) {
    throw new Error(
      'clave de la aserción del actor inválida (se espera PEM PKCS#8 o JWK privado)',
      { cause: error },
    );
  }
}

/** Firma la aserción del actor (JWT corto, anti-replay y ligado a la request). */
export class ActorAssertionSigner {
  private readonly key: KeyObject;
  private readonly ttl: number;

  constructor(private readonly config: ActorAssertionConfig) {
    if (!ACTOR_ALGS.includes(config.alg))
      throw new Error(`algoritmo de aserción inválido: ${String(config.alg)}`);
    this.ttl = config.ttlSeconds ?? 30;
    if (!Number.isInteger(this.ttl) || this.ttl < 1 || this.ttl > ACTOR_ASSERTION_MAX_TTL) {
      throw new Error(`ttlSeconds debe estar entre 1 y ${ACTOR_ASSERTION_MAX_TTL}`);
    }
    this.key = importKey(config);
    if (config.alg === 'EdDSA' && this.key.asymmetricKeyType !== 'ed25519')
      throw new Error('EdDSA requiere una clave Ed25519');
    if (config.alg === 'ES256' && this.key.asymmetricKeyType !== 'ec')
      throw new Error('ES256 requiere una clave EC P-256');
  }

  async sign(input: AssertionRequest, now: number = Date.now()): Promise<string> {
    const url = new URL(input.url);
    const claims: Record<string, unknown> = {
      email: input.actor.email,
      perms: input.actor.permissions,
      roles: input.actor.roles,
      htm: input.method.toUpperCase(),
      htu: htuOf(input.url),
      trace: input.traceId,
    };
    if (url.search.length > 1) claims.qh = queryHash(url.search.slice(1));
    if (isMutation(input.method)) claims.bh = bodyHash(input.body);
    const iat = Math.floor(now / 1000);
    return new SignJWT(
      Object.fromEntries(Object.entries(claims).filter(([, v]) => v !== undefined)),
    )
      .setProtectedHeader({
        alg: this.config.alg,
        typ: 'actor+jwt',
        ...(this.config.kid ? { kid: this.config.kid } : {}),
      })
      .setIssuer(this.config.issuer)
      .setAudience(this.config.audience)
      .setSubject(input.actor.id)
      .setIssuedAt(iat)
      .setExpirationTime(iat + this.ttl)
      .setJti(randomUUID())
      .sign(this.key);
  }

  /** JWKS con la(s) clave(s) pública(s) (vacío con HS256: el secreto compartido nunca se expone). */
  publicJwks(): { keys: JWK[] } {
    if (this.config.alg === 'HS256') return { keys: [] };
    const jwk = createPublicKey(this.key).export({ format: 'jwk' }) as JWK;
    return {
      keys: [
        {
          ...jwk,
          alg: this.config.alg,
          use: 'sig',
          ...(this.config.kid ? { kid: this.config.kid } : {}),
        },
      ],
    };
  }
}
