import type { ExecutionContext } from '@nestjs/common';
import type { RequestLike } from './types.js';

/** Contexto de ejecución mínimo para tests de guards. */
export function contextFor(
  request: RequestLike,
  handler: () => void = () => undefined,
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({}) }),
    getHandler: () => handler,
    getClass: () => class Dummy {},
  } as unknown as ExecutionContext;
}

export const baseSession = {
  sid: 'sid-aaaaaaaaaaaaaaaa',
  userId: 'u1',
  provider: 'test',
  authMethod: 'oidc',
  username: 'demo',
  roles: [],
  permissions: ['crm:contacts.read'],
  expiresAt: Date.now() + 60_000,
  createdAt: Date.now(),
  tokens: { accessToken: 't', accessTokenExpiresAt: Date.now() + 1000 },
} as const;
