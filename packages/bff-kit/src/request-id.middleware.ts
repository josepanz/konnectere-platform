import { Injectable, type NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { headerValue } from './cookies.js';
import type { RequestLike, ResponseLike } from './types.js';

const VALID_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Propaga o genera `X-Request-Id` y lo deja en `request.requestId` y en la respuesta. */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(request: RequestLike, response: ResponseLike, next: () => void): void {
    const incoming = headerValue(request.headers['x-request-id']);
    const id = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
    request.requestId = id;
    if (response.setHeader) response.setHeader('X-Request-Id', id);
    else response.header?.('X-Request-Id', id);
    next();
  }
}
