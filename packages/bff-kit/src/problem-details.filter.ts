import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { ProblemDetails } from '@josepanz/konnectere-contracts';
import { PROBLEM_JSON, titleFor } from './problem.js';
import type { RequestLike } from './types.js';

/** Convierte cualquier excepción a `application/problem+json` (RFC 9457) sin filtrar detalles internos. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<RequestLike>();
    const response: unknown = ctx.getResponse();
    const { httpAdapter } = this.adapterHost;

    const problem = this.toProblem(exception, request);
    if (problem.status >= 500) {
      this.logger.error(
        `[${request.requestId ?? '-'}] ${exception instanceof Error ? (exception.stack ?? exception.message) : String(exception)}`,
      );
    }
    httpAdapter.setHeader(response, 'Content-Type', PROBLEM_JSON);
    httpAdapter.reply(response, problem, problem.status);
  }

  toProblem(exception: unknown, request: RequestLike): ProblemDetails & { requestId?: string } {
    const base = { type: 'about:blank', instance: request.url } as const;
    const requestId = request.requestId;
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message =
        typeof body === 'string'
          ? body
          : ((body as { message?: string | string[] }).message ?? exception.message);
      const errors =
        typeof body === 'object' && Array.isArray((body as { message?: unknown }).message);
      return {
        ...base,
        title: titleFor(status),
        status,
        detail: Array.isArray(message) ? message.join('; ') : message,
        ...(errors ? { errors: message } : {}),
        ...(requestId ? { requestId } : {}),
      };
    }
    return {
      ...base,
      title: titleFor(500),
      status: 500,
      ...(requestId ? { requestId } : {}),
    };
  }
}
