import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { RequestIdMiddleware } from './request-id.middleware.js';
import { ProblemDetailsFilter } from './problem-details.filter.js';
import type { RequestLike } from './types.js';

function setup(request: RequestLike) {
  const adapter = { setHeader: vi.fn(), reply: vi.fn() };
  const filter = new ProblemDetailsFilter({ httpAdapter: adapter } as unknown as HttpAdapterHost);
  const response = {};
  const host = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ArgumentsHost;
  return { adapter, filter, host };
}

describe('ProblemDetailsFilter', () => {
  const request: RequestLike = {
    method: 'GET',
    url: '/api/crm/v1/x',
    headers: {},
    requestId: 'req-12345678',
  };

  it('mapea HttpException a problem+json', () => {
    const { adapter, filter, host } = setup(request);
    filter.catch(new ForbiddenException('Permisos insuficientes'), host);
    expect(adapter.setHeader).toHaveBeenCalledWith({}, 'Content-Type', 'application/problem+json');
    const [, body, status] = adapter.reply.mock.calls[0] ?? [];
    expect(status).toBe(403);
    expect(body).toMatchObject({
      title: 'Acceso denegado',
      status: 403,
      detail: 'Permisos insuficientes',
      instance: '/api/crm/v1/x',
      requestId: 'req-12345678',
    });
  });
  it('agrega errors[] cuando el mensaje es una lista', () => {
    const { adapter, filter, host } = setup(request);
    filter.catch(new BadRequestException(['a inválido', 'b requerido']), host);
    const [, body] = adapter.reply.mock.calls[0] ?? [];
    expect(body).toMatchObject({
      detail: 'a inválido; b requerido',
      errors: ['a inválido', 'b requerido'],
    });
  });
  it('oculta detalles de errores no controlados', () => {
    const { adapter, filter, host } = setup(request);
    vi.spyOn(filter['logger'], 'error').mockImplementation(() => undefined);
    filter.catch(new Error('password=secreto'), host);
    const [, body, status] = adapter.reply.mock.calls[0] ?? [];
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('secreto');
  });
});

describe('RequestIdMiddleware', () => {
  const mw = new RequestIdMiddleware();
  it('reutiliza un id válido', () => {
    const request: RequestLike = { method: 'GET', headers: { 'x-request-id': 'abc-12345678' } };
    const setHeader = vi.fn();
    const next = vi.fn();
    mw.use(request, { setHeader }, next);
    expect(request.requestId).toBe('abc-12345678');
    expect(setHeader).toHaveBeenCalledWith('X-Request-Id', 'abc-12345678');
    expect(next).toHaveBeenCalled();
  });
  it('genera uno si falta o es inválido', () => {
    const request: RequestLike = { method: 'GET', headers: { 'x-request-id': 'x y\n' } };
    mw.use(request, { setHeader: vi.fn() }, vi.fn());
    expect(request.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
