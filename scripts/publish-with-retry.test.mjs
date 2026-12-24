import { describe, expect, it } from 'vitest';
import {
  backoffMs,
  distTagFor,
  isRetryable,
  npmjsAllowed,
  npmjsEnabled,
  npmjsEnv,
  npmjsUserConfig,
  parse,
  scopeOf,
  withNpmjsPublishConfig,
} from './publish-with-retry.mjs';

describe('publish-with-retry', () => {
  it('reintenta solo errores transitorios con backoff exponencial', () => {
    expect(isRetryable('npm ERR! 409 Conflict')).toBe(true);
    expect(isRetryable('E403 Forbidden')).toBe(false);
    expect(backoffMs(3, 1000)).toBe(4000);
  });
  it('parsea dist-tag, --recursive y --npmjs-only', () => {
    expect(parse(['beta', '--recursive'])).toMatchObject({
      tag: 'beta',
      recursive: true,
      npmjsOnly: false,
    });
    expect(parse(['--npmjs-only'])).toMatchObject({ tag: undefined, npmjsOnly: true });
  });
  it('dist-tag según la versión', () => {
    expect(distTagFor('1.16.0')).toBe('latest');
    expect(distTagFor('1.16.0-beta.3')).toBe('beta');
    expect(distTagFor('1.16.0-next.1')).toBe('next');
  });
  it('npmjs solo publica paquetes del kit, nunca módulos de una solución', () => {
    expect(npmjsAllowed('@josepanz/konnectere-bff-kit')).toBe(true);
    expect(npmjsAllowed('@josepanz/konnectere-admin-web')).toBe(true);
    expect(npmjsAllowed('@josepanz/acme-backoffice-web')).toBe(false);
    expect(npmjsAllowed('@acme/konnectere-bff-kit')).toBe(false);
    expect(npmjsAllowed('konnectere-bff-kit')).toBe(false);
  });
  it('npmjs solo con PUBLISH_NPMJS=true y NPM_TOKEN', () => {
    expect(npmjsEnabled({ PUBLISH_NPMJS: 'true', NPM_TOKEN: 't' })).toBe(true);
    expect(npmjsEnabled({ PUBLISH_NPMJS: 'true' })).toBe(false);
    expect(npmjsEnabled({ PUBLISH_NPMJS: 'false', NPM_TOKEN: 't' })).toBe(false);
    expect(npmjsEnabled({ NPM_TOKEN: 't' })).toBe(false);
  });
  it('publishConfig y entorno apuntan el scope a npmjs con acceso público', () => {
    const pkg = {
      name: '@josepanz/konnectere-ui',
      version: '1.1.0',
      publishConfig: { registry: 'https://npm.pkg.github.com', access: 'restricted' },
    };
    expect(scopeOf(pkg.name)).toBe('@josepanz');
    expect(withNpmjsPublishConfig(pkg).publishConfig).toEqual({
      registry: 'https://registry.npmjs.org/',
      '@josepanz:registry': 'https://registry.npmjs.org/',
      access: 'public',
    });
    expect(withNpmjsPublishConfig(pkg).version).toBe('1.1.0');
    const env = npmjsEnv({ NPM_TOKEN: 'tok', PATH: 'x' }, pkg.name, 'cfg/.npmrc');
    expect(env.NPM_CONFIG_USERCONFIG).toBe('cfg/.npmrc');
    expect(env['npm_config_@josepanz:registry']).toBe('https://registry.npmjs.org/');
    expect(env.NPM_TOKEN).toBe('tok');
    expect(env.PATH).toBe('x');
  });
  it('el .npmrc temporal referencia ${NPM_TOKEN} sin guardar el valor', () => {
    const rc = npmjsUserConfig('@josepanz/konnectere-ui');
    expect(rc).toContain('@josepanz:registry=https://registry.npmjs.org/');
    expect(rc).toContain('//registry.npmjs.org/:_authToken=${NPM_TOKEN}');
    expect(rc).not.toMatch(/npm_[A-Za-z0-9]{20,}/);
  });
});
