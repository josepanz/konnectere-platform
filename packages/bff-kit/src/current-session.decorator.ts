import { createParamDecorator, type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { RequestLike, StoredSession } from './types.js';

export function extractSession(context: ExecutionContext): StoredSession {
  const session = context.switchToHttp().getRequest<RequestLike>().session;
  if (!session) throw new UnauthorizedException('Sesión requerida');
  return session;
}

/** Inyecta la sesión cargada por `SessionGuard` en el parámetro del handler. */
export const CurrentSession = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  extractSession(context),
);
