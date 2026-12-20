import { Injectable, type NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { headerValue } from './cookies.js';
import { activeTraceContext } from './telemetry/trace-context.js';
import type { RequestLike, ResponseLike } from './types.js';

const VALID_ID = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Propaga o genera `X-Request-Id` y lo deja en `request.requestId` y en la respuesta. Con OpenTelemetry
 * activo (`TelemetryModule`) deja también `request.traceId` = traceId del span activo y, si el cliente no
 * mandó un `X-Request-Id` válido, usa ese mismo traceId como id del request.
 */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(request: RequestLike, response: ResponseLike, next: () => void): void {
    const incoming = headerValue(request.headers['x-request-id']);
    const traceId = activeTraceContext()?.traceId;
    const id = incoming && VALID_ID.test(incoming) ? incoming : (traceId ?? randomUUID());
    request.requestId = id;
    if (traceId) request.traceId = traceId;
    if (response.setHeader) response.setHeader('X-Request-Id', id);
    else response.header?.('X-Request-Id', id);
    next();
  }
}
