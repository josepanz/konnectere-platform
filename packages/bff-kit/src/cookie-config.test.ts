import { describe, expect, it } from 'vitest';
import {
  cookieNames,
  cookieNamesFromEnv,
  cookieSettingsFromEnv,
  csrfCookieName,
  csrfCookieOptions,
  parseCookiePrefix,
  sessionCookieName,
  sessionCookieOptions,
} from './cookie-config.js';
import { CSRF_COOKIE, SESSION_COOKIE } from './constants.js';
import { sessionOptionsFromEnv } from './session.module.js';

describe('cookie-config', () => {
  it('por defecto knx, Secure y sin dominio (constantes viejas intactas)', () => {
    expect(cookieSettingsFromEnv({})).toEqual({ prefix: 'knx', secure: true });
    expect(cookieNamesFromEnv({ COOKIE_SECURE: 'false' })).toEqual({
      session: SESSION_COOKIE,
      csrf: CSRF_COOKIE,
    });
  });
  it('COOKIE_PREFIX cambia los nombres sin publicar paquetes propios', () => {
    const env = { COOKIE_PREFIX: 'acme', COOKIE_SECURE: 'false' };
    expect(sessionCookieName(env)).toBe('acme_sid');
    expect(csrfCookieName(env)).toBe('acme_csrf');
    expect(cookieNames({ prefix: 'acme', secure: false })).toEqual({
      session: 'acme_sid',
      csrf: 'acme_csrf',
    });
  });
  it('cookies __Host- solo con Secure y sin Domain', () => {
    expect(cookieNamesFromEnv({})).toEqual({ session: '__Host-knx_sid', csrf: '__Host-knx_csrf' });
    expect(sessionCookieName({ COOKIE_PREFIX: 'acme' })).toBe('__Host-acme_sid');
    expect(sessionCookieName({ COOKIE_PREFIX: 'acme', COOKIE_DOMAIN: 'acme.test' })).toBe(
      'acme_sid',
    );
    expect(sessionCookieName({ COOKIE_PREFIX: 'acme', COOKIE_SECURE: 'false' })).toBe('acme_sid');
    expect(sessionCookieOptions({ secure: true })).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
    expect(csrfCookieName({ COOKIE_PREFIX: 'acme' })).toBe('__Host-acme_csrf');
    expect(csrfCookieName({ COOKIE_PREFIX: 'acme', COOKIE_DOMAIN: 'acme.test' })).toBe('acme_csrf');
    expect(csrfCookieName({ COOKIE_PREFIX: 'acme', COOKIE_SECURE: 'false' })).toBe('acme_csrf');
    // __Host- exige Path=/, Secure y sin Domain: las opciones lo respetan.
    expect(csrfCookieOptions({ secure: true })).toEqual({
      httpOnly: false,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
  });
  it('valida el prefijo y COOKIE_SECURE', () => {
    expect(parseCookiePrefix(' ')).toBe('knx');
    for (const bad of ['A', 'x', '1abc', 'acme-x', 'abcdefghijklmnopq', 'acme_'])
      expect(() => parseCookiePrefix(bad)).toThrow(/COOKIE_PREFIX inválido/);
    expect(() => cookieSettingsFromEnv({ COOKIE_SECURE: 'quizas' })).toThrow(/COOKIE_SECURE/);
    expect(cookieSettingsFromEnv({ COOKIE_SECURE: 'off', COOKIE_DOMAIN: 'acme.test' })).toEqual({
      prefix: 'knx',
      secure: false,
      domain: 'acme.test',
    });
  });
  it('opciones de cookie para quien las emite (auth-bff)', () => {
    const settings = { secure: true, domain: 'acme.test' };
    expect(sessionCookieOptions(settings, 60)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      domain: 'acme.test',
      maxAge: 60_000,
    });
    expect(csrfCookieOptions({ secure: false })).toEqual({
      httpOnly: false,
      secure: false,
      sameSite: 'lax',
      path: '/',
    });
  });
  it('sessionOptionsFromEnv respeta el env aislado (no process.env)', () => {
    const options = sessionOptionsFromEnv({
      REDIS_URL: 'redis://localhost:6379',
      COOKIE_PREFIX: 'tkb',
      COOKIE_SECURE: 'false',
    });
    expect(options.cookies).toEqual({ prefix: 'tkb', secure: false });
  });
});
