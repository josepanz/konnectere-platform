import { createHash } from 'node:crypto';

/** Header que lleva la aserción firmada del actor (operador humano) del proxy al core. */
export const ACTOR_ASSERTION_HEADER = 'x-actor-assertion';
export const ACTOR_ALGS = ['EdDSA', 'ES256', 'HS256'] as const;
export type ActorAlg = (typeof ACTOR_ALGS)[number];
/** Vida máxima de una aserción (segundos). */
export const ACTOR_ASSERTION_MAX_TTL = 60;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const isMutation = (method: string): boolean => !SAFE_METHODS.has(method.toUpperCase());

/** SHA-256 en base64url del cuerpo (vacío si no hay): el claim `bh` de la aserción. */
export function bodyHash(body: Uint8Array | string | undefined): string {
  return createHash('sha256')
    .update(body ?? '')
    .digest('base64url');
}

/** SHA-256 en base64url de la query string cruda (sin `?`): el claim `qh`. */
export function queryHash(search: string): string {
  return createHash('sha256').update(search).digest('base64url');
}

/** `origin + pathname` de una URL, sin query ni fragmento: el claim `htu`. */
export function htuOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}
