import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  parseServiceApiKeys,
  ServiceAuthGuard,
  type ServiceRequestLike,
} from './service-auth.guard.js';
import { contextFor } from './testing.js';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

describe('parseServiceApiKeys', () => {
  it('parsea id:hash y valida formato', () => {
    const keys = parseServiceApiKeys(`a:${sha('x')}, b:${sha('y').toUpperCase()}`);
    expect([...keys.keys()]).toEqual(['a', 'b']);
    expect(keys.get('b')).toBe(sha('y'));
    expect(parseServiceApiKeys(undefined).size).toBe(0);
    expect(() => parseServiceApiKeys('a:nothex')).toThrow(/SERVICE_API_KEYS/);
    expect(() => parseServiceApiKeys(`:${sha('x')}`)).toThrow(/SERVICE_API_KEYS/);
  });
});

describe('ServiceAuthGuard', () => {
  const guard = new ServiceAuthGuard({
    keys: parseServiceApiKeys(`crm:${sha('k-crm')},adm:${sha('k-adm')}`),
  });
  const req = (key?: string | string[]): ServiceRequestLike => ({
    method: 'POST',
    headers: key === undefined ? {} : { 'x-api-key': key },
  });

  it('acepta una key válida y fija request.service', () => {
    const request = req('k-adm');
    expect(guard.canActivate(contextFor(request))).toBe(true);
    expect(request.service).toEqual({ id: 'adm' });
  });
  it('401 sin key o con key inválida', () => {
    expect(() => guard.canActivate(contextFor(req()))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(contextFor(req('nope')))).toThrow(UnauthorizedException);
  });
  it('toma el primer valor si llega repetido', () => {
    expect(guard.canActivate(contextFor(req(['k-crm', 'x'])))).toBe(true);
  });
  it('un hash malformado en el mapa da 401, no 500', () => {
    const broken = new ServiceAuthGuard({
      keys: new Map([
        ['bad', 'xyz'],
        ['short', 'abcd'],
        ['ok', sha('k-ok')],
      ]),
    });
    expect(() => broken.canActivate(contextFor(req('otra')))).toThrow(UnauthorizedException);
    expect(broken.canActivate(contextFor(req('k-ok')))).toBe(true);
  });
  it('sin keys configuradas rechaza todo', () => {
    const empty = new ServiceAuthGuard({ keys: new Map() });
    expect(() => empty.canActivate(contextFor(req('k-crm')))).toThrow(UnauthorizedException);
  });
});
