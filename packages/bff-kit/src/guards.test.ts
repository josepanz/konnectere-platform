import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { CsrfGuard } from './csrf.guard.js';
import { PERMISSIONS_KEY, PermissionsGuard, RequirePermissions } from './permissions.guard.js';
import { SessionGuard } from './session.guard.js';
import { type RedisLike, RedisSessionStore } from './session.store.js';
import { baseSession, contextFor } from './testing.js';
import type { RequestLike } from './types.js';

const SID = 'abcdefghijklmnop1234';

function makeSessionGuard(stored: unknown, reflector = new Reflector()) {
  const redis: RedisLike = {
    get: vi.fn().mockResolvedValue(stored === null ? null : JSON.stringify(stored)),
  };
  const store = new RedisSessionStore(redis, {});
  return { guard: new SessionGuard(store, reflector, {}), redis };
}

describe('SessionGuard', () => {
  it('carga la sesión desde la cookie knx_sid', async () => {
    const { guard, redis } = makeSessionGuard({ ...baseSession, sid: SID });
    const request: RequestLike = { method: 'GET', headers: { cookie: `a=1; knx_sid=${SID}` } };
    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(redis.get).toHaveBeenCalledWith(`knx:sess:${SID}`);
    expect(request.session?.userId).toBe('u1');
  });
  it('401 sin cookie, sesión inexistente, expirada o corrupta', async () => {
    const noCookie = makeSessionGuard(null).guard;
    await expect(
      noCookie.canActivate(contextFor({ method: 'GET', headers: {} })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    const headers = { cookie: `knx_sid=${SID}` };
    for (const stored of [null, { ...baseSession, expiresAt: 1 }, { nope: true }]) {
      const { guard } = makeSessionGuard(stored);
      await expect(
        guard.canActivate(contextFor({ method: 'GET', headers })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });
  it('rechaza sid con formato inválido sin consultar Redis', async () => {
    const { guard, redis } = makeSessionGuard(null);
    await expect(
      guard.canActivate(contextFor({ method: 'GET', headers: { cookie: 'knx_sid=../../x' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(redis.get).not.toHaveBeenCalled();
  });
  it('respeta @Public()', async () => {
    const reflector = { getAllAndOverride: vi.fn().mockReturnValue(true) } as unknown as Reflector;
    const { guard } = makeSessionGuard(null, reflector);
    await expect(guard.canActivate(contextFor({ method: 'GET', headers: {} }))).resolves.toBe(true);
  });
});

describe('PermissionsGuard', () => {
  function guardWith(requirement: unknown) {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(requirement),
    } as unknown as Reflector;
    return new PermissionsGuard(reflector);
  }
  const withPerms = (permissions: string[]): RequestLike => ({
    method: 'GET',
    headers: {},
    session: { ...baseSession, permissions: permissions as never, roles: [] },
  });

  it('pasa si no hay requisito', () => {
    expect(guardWith(undefined).canActivate(contextFor(withPerms([])))).toBe(true);
  });
  it('any / all', () => {
    const requirement = { permissions: ['crm:contacts.read', 'crm:contacts.write'], mode: 'all' };
    expect(() =>
      guardWith(requirement).canActivate(contextFor(withPerms(['crm:contacts.read']))),
    ).toThrow(ForbiddenException);
    expect(
      guardWith({ ...requirement, mode: 'any' }).canActivate(
        contextFor(withPerms(['crm:contacts.read'])),
      ),
    ).toBe(true);
  });
  it('platform:admin satisface todo', () => {
    const requirement = { permissions: ['admin:users.write'], mode: 'all' };
    expect(guardWith(requirement).canActivate(contextFor(withPerms(['platform:admin'])))).toBe(
      true,
    );
  });
  it('401 sin sesión', () => {
    const request: RequestLike = { method: 'GET', headers: {} };
    expect(() =>
      guardWith({ permissions: ['a:b.c'], mode: 'any' }).canActivate(contextFor(request)),
    ).toThrow(UnauthorizedException);
  });
  it('@RequirePermissions guarda metadata con modo', () => {
    class Controller {
      @RequirePermissions('crm:contacts.read', 'crm:contacts.write', { mode: 'all' })
      handler(): void {}
      @RequirePermissions('crm:contacts.read')
      other(): void {}
    }
    const proto = Controller.prototype;
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.handler)).toEqual({
      permissions: ['crm:contacts.read', 'crm:contacts.write'],
      mode: 'all',
    });
    expect(Reflect.getMetadata(PERMISSIONS_KEY, proto.other).mode).toBe('any');
  });
});

describe('CsrfGuard', () => {
  const guard = new CsrfGuard();
  const req = (method: string, cookie?: string, header?: string): RequestLike => ({
    method,
    headers: {
      ...(cookie ? { cookie: `knx_csrf=${cookie}` } : {}),
      ...(header ? { 'x-csrf-token': header } : {}),
    },
  });
  it('métodos seguros pasan sin token', () => {
    expect(guard.canActivate(contextFor(req('GET')))).toBe(true);
  });
  it('POST con cookie y header iguales pasa', () => {
    expect(guard.canActivate(contextFor(req('POST', 'tok123', 'tok123')))).toBe(true);
  });
  it('POST sin header, sin cookie o distintos => 403', () => {
    for (const r of [
      req('POST', 'tok'),
      req('DELETE', undefined, 'tok'),
      req('PUT', 'a', 'b'),
      req('PATCH', 'ab', 'abc'),
    ]) {
      expect(() => guard.canActivate(contextFor(r))).toThrow(ForbiddenException);
    }
  });
});

describe('COOKIE_PREFIX en los guards', () => {
  const cookies = { prefix: 'acme', secure: false };
  it('SessionGuard lee <prefix>_sid y no knx_sid', async () => {
    const redis: RedisLike = {
      get: vi.fn().mockResolvedValue(JSON.stringify({ ...baseSession, sid: SID })),
    };
    const guard = new SessionGuard(new RedisSessionStore(redis, {}), new Reflector(), { cookies });
    await expect(
      guard.canActivate(contextFor({ method: 'GET', headers: { cookie: `acme_sid=${SID}` } })),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(contextFor({ method: 'GET', headers: { cookie: `knx_sid=${SID}` } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('CsrfGuard compara <prefix>_csrf con el header', () => {
    const guard = new CsrfGuard(undefined, { cookies });
    const post = (cookie: string): RequestLike => ({
      method: 'POST',
      headers: { cookie, 'x-csrf-token': 'tok' },
    });
    expect(guard.canActivate(contextFor(post('acme_csrf=tok')))).toBe(true);
    expect(() => guard.canActivate(contextFor(post('knx_csrf=tok')))).toThrow(ForbiddenException);
  });
});

describe('SessionGuard slidingTouch', () => {
  it('no toca el store por defecto y sí con slidingTouch', async () => {
    const stored = { ...baseSession, sid: SID };
    const make = (options: { slidingTouch?: boolean }) => {
      const redis = {
        get: vi.fn().mockResolvedValue(JSON.stringify(stored)),
        set: vi.fn().mockResolvedValue('OK'),
        del: vi.fn(),
      };
      return {
        redis,
        guard: new SessionGuard(new RedisSessionStore(redis, {}), new Reflector(), options),
      };
    };
    const headers = { cookie: `knx_sid=${SID}` };
    const off = make({});
    await off.guard.canActivate(contextFor({ method: 'GET', headers }));
    expect(off.redis.set).not.toHaveBeenCalled();
    const on = make({ slidingTouch: true });
    await on.guard.canActivate(contextFor({ method: 'GET', headers }));
    expect(on.redis.set).toHaveBeenCalledTimes(1);
  });
});
