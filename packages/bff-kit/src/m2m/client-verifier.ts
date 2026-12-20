import { resolveKey, verifyJwt, type VerifierKeys } from './keys.js';

export interface ClientIdentity {
  /** `client_id` (o `azp`/`sub`) del cliente OAuth2 que llama (el proxy). */
  clientId: string;
  scopes: string[];
}

export interface ClientTokenVerifierOptions {
  issuer: string;
  /** `aud` esperado: este core. */
  audience: string;
  keys: VerifierKeys;
  algorithms?: readonly string[];
  clockToleranceSeconds?: number;
}

/** El token del cliente no es aceptable (401) o no tiene el scope pedido (403). */
export class ClientRejectedError extends Error {
  constructor(
    readonly status: 401 | 403,
    readonly reason: string,
  ) {
    super(`cliente rechazado: ${reason}`);
    this.name = 'ClientRejectedError';
  }
}

export interface ClientTokenVerifier {
  verify(authorization: string | string[] | undefined): Promise<ClientIdentity>;
  requireScopes(client: ClientIdentity, required: readonly string[]): void;
}

export const parseBearer = (header: string | string[] | undefined): string | undefined => {
  const value = Array.isArray(header) ? header[0] : header;
  const match = /^Bearer\s+([\w.~+/=-]+)$/i.exec(value ?? '');
  return match?.[1];
};

function scopesOf(payload: Record<string, unknown>): string[] {
  if (typeof payload.scope === 'string') return payload.scope.split(/\s+/).filter(Boolean);
  return Array.isArray(payload.scp)
    ? payload.scp.filter((s): s is string => typeof s === 'string')
    : [];
}

/** Valida el access token OAuth2 (client credentials) con el que el proxy se presenta ante el core. */
export function createClientTokenVerifier(
  options: ClientTokenVerifierOptions,
): ClientTokenVerifier {
  const key = resolveKey(options.keys);
  const algorithms = [
    ...(options.algorithms ??
      ('secret' in options.keys ? ['HS256'] : ['RS256', 'ES256', 'EdDSA', 'PS256'])),
  ];
  return {
    async verify(authorization) {
      const token = parseBearer(authorization);
      if (!token) throw new ClientRejectedError(401, 'missing');
      let payload;
      try {
        payload = await verifyJwt(token, key, {
          issuer: options.issuer,
          audience: options.audience,
          algorithms,
          clockTolerance: options.clockToleranceSeconds ?? 5,
        });
      } catch {
        throw new ClientRejectedError(401, 'invalid-token');
      }
      const clientId = [payload.client_id, payload.azp, payload.sub].find(
        (v): v is string => typeof v === 'string' && v !== '',
      );
      if (!clientId) throw new ClientRejectedError(401, 'no-client');
      return { clientId, scopes: scopesOf(payload) };
    },
    requireScopes(client, required) {
      if (required.some((scope) => !client.scopes.includes(scope)))
        throw new ClientRejectedError(403, 'scope');
    },
  };
}
