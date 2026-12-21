import { generateKeyPairSync } from 'node:crypto';
import type { HttpAdapterHost } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import {
  PROXY_HANDLER,
  ProxyModule,
  proxyOptionsFromEnv,
  type ProxyModuleOptions,
} from './proxy.module.js';
import type { ProxyHandler } from './handler.js';

const BASE = {
  PROXY_UPSTREAM_URL: 'https://core.example.test',
  PROXY_ROUTES_FILE: '/etc/routes.yaml',
};
const noFiles = (path: string): string => {
  throw new Error(`no existe ${path}`);
};

describe('proxyOptionsFromEnv', () => {
  it('client-credentials por defecto, con secreto desde archivo y rotación', () => {
    const files: Record<string, string> = {
      '/run/s': 'secreto-nuevo\n',
      '/run/p': 'secreto-viejo',
    };
    const options = proxyOptionsFromEnv(
      {
        ...BASE,
        M2M_TOKEN_URL: 'https://idp.example.test/token',
        M2M_CLIENT_ID: 'acme-proxy',
        M2M_CLIENT_SECRET_FILE: '/run/s',
        M2M_CLIENT_SECRET_PREVIOUS_FILE: '/run/p',
        M2M_AUDIENCE: 'core-api',
        M2M_SCOPE: 'core:read core:write',
        PROXY_MOUNT_PATH: '/api/orders/v1',
        PROXY_MODULE: 'orders',
        PROXY_RATE_LIMIT_PER_MINUTE: '120',
      },
      (p) => files[p] ?? noFiles(p),
    );
    expect(options).toMatchObject({
      upstream: 'https://core.example.test',
      routes: '/etc/routes.yaml',
      mountPath: '/api/orders/v1',
      module: 'orders',
      clientId: 'acme-proxy',
      limits: { rateLimit: { max: 120, windowMs: 60_000 } },
      auth: {
        mode: 'client-credentials',
        clientSecrets: ['secreto-nuevo', 'secreto-viejo'],
        audience: 'core-api',
        scope: 'core:read core:write',
      },
    });
    expect(options.actorAssertion).toBeUndefined();
  });

  it('aserción del actor EdDSA con la clave privada desde archivo', () => {
    const pem = generateKeyPairSync('ed25519').privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }) as string;
    const options = proxyOptionsFromEnv(
      {
        ...BASE,
        PROXY_AUTH_MODE: 'none',
        PROXY_ACTOR_ASSERTION_ALG: 'EdDSA',
        PROXY_ACTOR_ASSERTION_PRIVATE_KEY_FILE: '/run/k',
        PROXY_ACTOR_ASSERTION_AUDIENCE: 'core-api',
        PROXY_ACTOR_ASSERTION_KID: 'k1',
      },
      () => pem,
    );
    expect(options.actorAssertion).toMatchObject({
      alg: 'EdDSA',
      kid: 'k1',
      audience: 'core-api',
      issuer: 'proxy',
    });
    expect(options.actorAssertion?.key).toContain('BEGIN PRIVATE KEY');
  });

  it('session-token con refresh vía auth-bff, legacy-basic y mtls', () => {
    expect(
      proxyOptionsFromEnv({
        ...BASE,
        PROXY_AUTH_MODE: 'session-token',
        PROXY_AUTH_BFF_URL: 'http://auth-bff/api/auth/v1/internal/session/refresh',
        PROXY_AUTH_BFF_API_KEY: 'k',
      }).auth,
    ).toEqual({
      mode: 'session-token',
      refresh: { url: 'http://auth-bff/api/auth/v1/internal/session/refresh', apiKey: 'k' },
    });
    expect(
      proxyOptionsFromEnv({
        ...BASE,
        PROXY_AUTH_MODE: 'legacy-basic',
        M2M_BASIC_USER: 'u',
        M2M_BASIC_PASSWORD: 'p',
      }).auth,
    ).toEqual({ mode: 'legacy-basic', user: 'u', password: 'p' });
    expect(
      proxyOptionsFromEnv({
        ...BASE,
        PROXY_AUTH_MODE: 'mtls',
        M2M_MTLS_CERT: 'c',
        M2M_MTLS_KEY: 'k',
      }).auth,
    ).toEqual({ mode: 'mtls', cert: 'c', key: 'k' });
  });

  it('errores de configuración claros', () => {
    expect(() => proxyOptionsFromEnv({})).toThrow(/PROXY_UPSTREAM_URL/);
    expect(() => proxyOptionsFromEnv({ ...BASE, PROXY_AUTH_MODE: 'oauth' })).toThrow(
      /PROXY_AUTH_MODE inválido/,
    );
    expect(() => proxyOptionsFromEnv({ ...BASE, M2M_TOKEN_URL: 'x', M2M_CLIENT_ID: 'c' })).toThrow(
      /M2M_CLIENT_SECRET/,
    );
    expect(() =>
      proxyOptionsFromEnv({ ...BASE, PROXY_AUTH_MODE: 'none', PROXY_ACTOR_ASSERTION_ALG: 'RS256' }),
    ).toThrow(/ALG inválido/);
    expect(() =>
      proxyOptionsFromEnv({ ...BASE, PROXY_AUTH_MODE: 'none', PROXY_ACTOR_ASSERTION_ALG: 'HS256' }),
    ).toThrow(/SECRET es obligatoria/);
    expect(() =>
      proxyOptionsFromEnv({
        ...BASE,
        PROXY_AUTH_MODE: 'session-token',
        PROXY_AUTH_BFF_URL: 'http://x',
      }),
    ).toThrow(/PROXY_AUTH_BFF_API_KEY/);
  });
});

describe('ProxyModule', () => {
  const options: ProxyModuleOptions = {
    upstream: 'https://core.example.test',
    routes: [{ method: 'GET', path: '/a', authenticatedOnly: true }],
    auth: { mode: 'none' },
    mountPath: '/api/x/v1',
  };

  it('forRoot falla al arrancar con rutas inválidas (sin permiso) o ilegibles', () => {
    expect(() =>
      ProxyModule.forRoot({ ...options, routes: [{ method: 'GET', path: '/a' }] }),
    ).toThrow(/no declara permission/);
    expect(() => ProxyModule.forRoot({ ...options, routes: '/no/existe.yaml' })).toThrow();
  });

  it('forRoot acepta rutas en línea (YAML/JSON) y exporta el handler', () => {
    const mod = ProxyModule.forRoot({
      ...options,
      routes: '- { method: GET, path: /a, authenticatedOnly: true }\n',
    });
    expect(mod.exports).toContain(PROXY_HANDLER);
  });

  it('onModuleInit monta el handler en el path configurado y exige Express', () => {
    const handler = vi.fn() as unknown as ProxyHandler;
    const use = vi.fn();
    const host = { httpAdapter: { getInstance: () => ({ use }) } } as unknown as HttpAdapterHost;
    new ProxyModule(host, options, handler).onModuleInit();
    expect(use).toHaveBeenCalledWith('/api/x/v1', handler);
    const fastify = { httpAdapter: { getInstance: () => ({}) } } as unknown as HttpAdapterHost;
    expect(() => new ProxyModule(fastify, options, handler).onModuleInit()).toThrow(/Express/);
  });
});
