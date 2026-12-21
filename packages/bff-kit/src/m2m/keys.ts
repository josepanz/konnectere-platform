import {
  createLocalJWKSet,
  createRemoteJWKSet,
  jwtVerify,
  type JSONWebKeySet,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';

/** Claves de verificación: JWKS local, URL de un JWKS, o secreto compartido (HS256). */
export type VerifierKeys = { jwks: JSONWebKeySet } | { jwksUrl: string } | { secret: string };

export type ResolvedKey = Uint8Array | JWTVerifyGetKey;

export function resolveKey(keys: VerifierKeys): ResolvedKey {
  if ('secret' in keys) return new TextEncoder().encode(keys.secret);
  if ('jwks' in keys) return createLocalJWKSet(keys.jwks);
  return createRemoteJWKSet(new URL(keys.jwksUrl));
}

export interface VerifyJwtOptions {
  issuer?: string;
  audience: string;
  algorithms: string[];
  clockTolerance: number;
  requiredClaims?: string[];
}

/** `jwtVerify` acepta tanto un secreto como una función de claves; los tipos de jose los separan en sobrecargas. */
export async function verifyJwt(
  token: string,
  key: ResolvedKey,
  options: VerifyJwtOptions,
): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, key as JWTVerifyGetKey, options);
  return payload;
}
