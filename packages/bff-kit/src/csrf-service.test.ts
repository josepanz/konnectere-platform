import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { CsrfGuard } from './csrf.guard.js';
import { ServiceAuthGuard } from './service-auth.guard.js';
import { ServiceToService } from './service-to-service.js';
import { contextFor } from './testing.js';
import type { RequestLike } from './types.js';

@ServiceToService()
class InternalController {
  ingest(): void {}
}
class BrowserController {
  save(): void {}
}

const post = (headers: RequestLike['headers']): RequestLike => ({ method: 'POST', headers });
const internal = (request: RequestLike) => {
  const ctx = contextFor(request, InternalController.prototype.ingest);
  (ctx as { getClass: () => unknown }).getClass = () => InternalController;
  return ctx;
};
const browser = (request: RequestLike) => {
  const ctx = contextFor(request, BrowserController.prototype.save);
  (ctx as { getClass: () => unknown }).getClass = () => BrowserController;
  return ctx;
};

describe('CsrfGuard + @ServiceToService()', () => {
  const guard = new CsrfGuard(new Reflector());

  it('ruta M2M con X-Api-Key y sin cookie de sesión: sin token CSRF', () => {
    expect(guard.canActivate(internal(post({ 'x-api-key': 'k' })))).toBe(true);
  });

  it('ruta M2M con cookie de sesión: CSRF se exige igual', () => {
    const headers = { 'x-api-key': 'k', cookie: '__Host-knx_sid=abcdefghijklmnop1234' };
    expect(() => guard.canActivate(internal(post(headers)))).toThrow(ForbiddenException);
    const ok = { ...headers, cookie: `${headers.cookie}; __Host-knx_csrf=t`, 'x-csrf-token': 't' };
    expect(guard.canActivate(internal(post(ok)))).toBe(true);
  });

  it('ruta M2M sin X-Api-Key: CSRF se exige', () => {
    expect(() => guard.canActivate(internal(post({})))).toThrow(ForbiddenException);
  });

  it('ruta sin la marca: X-Api-Key no exime del CSRF', () => {
    expect(() => guard.canActivate(browser(post({ 'x-api-key': 'k' })))).toThrow(
      ForbiddenException,
    );
  });

  it('sin Reflector (uso anterior) se comporta como siempre', () => {
    expect(() => new CsrfGuard().canActivate(internal(post({ 'x-api-key': 'k' })))).toThrow(
      ForbiddenException,
    );
  });

  it('la marca aplica ServiceAuthGuard: una clave inválida sigue dando 401', () => {
    const service = new ServiceAuthGuard({ keys: new Map() });
    expect(() => service.canActivate(internal(post({ 'x-api-key': 'k' })))).toThrow(
      UnauthorizedException,
    );
    expect(Reflect.getMetadata('__guards__', InternalController)).toContain(ServiceAuthGuard);
  });
});
