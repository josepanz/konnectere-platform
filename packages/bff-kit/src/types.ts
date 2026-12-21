import type { Session } from '@josepanz/konnectere-contracts';

/** Tokens OIDC. Viven sólo en Redis; nunca se envían al browser. */
export interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  /** Epoch ms de expiración del access token. */
  accessTokenExpiresAt: number;
}

/**
 * Formato de la sesión en Redis (JSON) bajo `knx:sess:<sid>`.
 * Lo escribe `konnectere-auth-bff`; el resto de BFFs sólo lo lee.
 */
export interface StoredSession extends Session {
  sid: string;
  tokens: StoredTokens;
  createdAt: number;
}

/** Subconjunto mínimo de un request HTTP (compatible con Express y Fastify). */
export interface RequestLike {
  method: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  session?: StoredSession;
  requestId?: string;
  /** traceId de la traza (OTel activo) o, sin OTel, ausente: los consumidores caen a `requestId`. */
  traceId?: string;
  /** IP del cliente (Express la resuelve según `trust proxy`). */
  ip?: string;
}

export interface ResponseLike {
  setHeader?(name: string, value: string): unknown;
  header?(name: string, value: string): unknown;
}
