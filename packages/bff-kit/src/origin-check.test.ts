import { describe, expect, it } from 'vitest';
import { checkRequestOrigin, originPolicyFromEnv } from './origin-check.js';

const policy = { allowedOrigins: ['https://app.acme.test'], allowSameSite: true };
const browser = { hasSessionCookie: true, serviceToService: false };

describe('originPolicyFromEnv', () => {
  it('ALLOWED_ORIGINS gana; si falta, el origen de APP_BASE_URL o PUBLIC_APP_URL', () => {
    expect(
      originPolicyFromEnv({
        ALLOWED_ORIGINS: 'https://a.acme.test/, https://b.acme.test:8443',
        APP_BASE_URL: 'https://otra.acme.test',
      }),
    ).toEqual({
      allowedOrigins: ['https://a.acme.test', 'https://b.acme.test:8443'],
      allowSameSite: false,
    });
    expect(originPolicyFromEnv({ APP_BASE_URL: 'https://app.acme.test/portal/' })).toEqual({
      allowedOrigins: ['https://app.acme.test'],
      allowSameSite: false,
    });
    expect(
      originPolicyFromEnv({
        PUBLIC_APP_URL: 'http://localhost:5173',
        CSRF_ALLOW_SAME_SITE: 'true',
      }),
    ).toEqual({ allowedOrigins: ['http://localhost:5173'], allowSameSite: true });
    expect(originPolicyFromEnv({})).toEqual({ allowedOrigins: [], allowSameSite: false });
  });
  it('falla al arrancar ante un origen inválido', () => {
    expect(() => originPolicyFromEnv({ ALLOWED_ORIGINS: 'acme.test' })).toThrow(/ALLOWED_ORIGINS/);
    expect(() => originPolicyFromEnv({ ALLOWED_ORIGINS: 'ftp://acme.test' })).toThrow(/http/);
    expect(() => originPolicyFromEnv({ CSRF_ALLOW_SAME_SITE: 'tal vez' })).toThrow(
      /CSRF_ALLOW_SAME_SITE/,
    );
  });
});

describe('checkRequestOrigin', () => {
  it('Origin del propio host (con puerto) o de la allowlist', () => {
    expect(
      checkRequestOrigin(
        { origin: 'http://localhost:3005', host: 'localhost:3005' },
        policy,
        browser,
      ),
    ).toBeUndefined();
    expect(
      checkRequestOrigin({ origin: 'https://app.acme.test' }, policy, browser),
    ).toBeUndefined();
    expect(checkRequestOrigin({ origin: 'https://app.acme.test.evil.test' }, policy, browser)).toBe(
      'origin-not-allowed',
    );
    expect(checkRequestOrigin({ origin: 'null', host: 'null' }, policy, browser)).toBe(
      'origin-not-allowed',
    );
  });
  it('Sec-Fetch-Site cuando no hay Origin', () => {
    expect(
      checkRequestOrigin({ 'sec-fetch-site': 'same-origin' }, policy, browser),
    ).toBeUndefined();
    expect(checkRequestOrigin({ 'sec-fetch-site': 'same-site' }, policy, browser)).toBeUndefined();
    expect(
      checkRequestOrigin(
        { 'sec-fetch-site': 'same-site' },
        { ...policy, allowSameSite: false },
        browser,
      ),
    ).toBe('same-site-not-allowed');
    expect(checkRequestOrigin({ 'sec-fetch-site': 'cross-site' }, policy, browser)).toBe(
      'cross-site',
    );
    expect(checkRequestOrigin({ 'sec-fetch-site': 'raro' }, policy, browser)).toBe('cross-site');
  });
  it('sin Origin ni Sec-Fetch-Site: solo sin sesión o en rutas @ServiceToService()', () => {
    expect(checkRequestOrigin({}, policy, browser)).toBe('no-origin-with-session');
    expect(checkRequestOrigin({}, policy, { ...browser, hasSessionCookie: false })).toBeUndefined();
    expect(checkRequestOrigin({}, policy, { ...browser, serviceToService: true })).toBeUndefined();
  });
});
