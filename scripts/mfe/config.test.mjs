import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseBumpTitle } from './bump.mjs';
import { findViolations } from './channel-guard.mjs';
import { addToRegistry, names, registeredAliases } from './cli.mjs';
import {
  DEFAULT_CONFIG,
  loadConfig,
  matchMfePackage,
  packageName,
  resolveConfig,
  shellRepo,
} from './config.mjs';
import { registeredMfes } from './drift.mjs';
import { planBump, planNotify } from './lib.mjs';

const ACME = resolveConfig({
  name: 'acme',
  displayName: 'Acme',
  scope: '@acme',
  owner: 'acme-org',
  packagePrefix: 'acme-',
  aliasScope: '@acme',
  upstream: { version: '1.13.0' },
});

const dirs = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop(), { recursive: true, force: true });
});
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'knx-cfg-'));
  dirs.push(dir);
  return dir;
};

describe('loadConfig', () => {
  it('sin archivo devuelve los defaults del ecosistema', () => {
    expect(loadConfig(tmp())).toEqual(resolveConfig(DEFAULT_CONFIG));
    expect(loadConfig(tmp()).scope).toBe('@josepanz');
  });
  it('lee platform.config.json y mezcla con los defaults', () => {
    const dir = tmp();
    writeFileSync(
      join(dir, 'platform.config.json'),
      JSON.stringify({ name: 'acme', scope: '@acme', owner: 'acme', packagePrefix: 'acme-' }),
    );
    const config = loadConfig(dir);
    expect(config.scope).toBe('@acme');
    expect(config.registry).toBe('npm.pkg.github.com');
    expect(config.upstream.scope).toBe('@josepanz');
  });
  it('konnectere.config.json tiene prioridad y valida los valores', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'konnectere.config.json'), JSON.stringify({ scope: 'acme' }));
    expect(() => loadConfig(dir)).toThrow(/scope/);
  });
  it('upstream null desactiva el upstream', () => {
    expect(resolveConfig({ upstream: null }).upstream).toBeNull();
  });
});

describe('identidad configurable', () => {
  it('matchMfePackage distingue propio y upstream', () => {
    expect(matchMfePackage(ACME, '@acme/acme-crm-web')).toEqual({ id: 'crm-web', upstream: false });
    expect(matchMfePackage(ACME, '@josepanz/konnectere-crm-web')).toEqual({
      id: 'crm-web',
      upstream: true,
    });
    expect(matchMfePackage(ACME, '@otro/x-crm-web')).toBeUndefined();
    expect(shellRepo(ACME)).toBe('acme-org/acme-shell');
  });
  it('names usa scope, prefijo y alias de la config', () => {
    expect(names('crm', ACME)).toEqual({
      id: 'crm',
      pkg: '@acme/acme-crm-web',
      alias: '@acme/crm-web',
      exportName: 'crmModule',
    });
    expect(names('crm', ACME, { upstream: true }).pkg).toBe(
      packageName(ACME, 'crm-web', { upstream: true }),
    );
    expect(names('crm', ACME, { upstream: true }).pkg).toBe('@josepanz/konnectere-crm-web');
  });
  it('registeredAliases y registeredMfes siguen el aliasScope', () => {
    const source = addToRegistry(
      `// mfe:imports:start\n// mfe:imports:end\n// mfe:modules:start\n// mfe:modules:end`,
      names('crm', ACME),
    );
    expect(registeredAliases(source, ACME)).toEqual(['@acme/crm-web']);
    expect(registeredAliases(source)).toEqual([]);
    const pkg = {
      dependencies: { '@acme/crm-web': 'npm:@acme/acme-crm-web@1.0.0', '@acme/ui': 'x' },
    };
    expect(registeredMfes(pkg, ACME).map((m) => m.alias)).toEqual(['@acme/crm-web']);
  });
  it('planBump/planNotify aceptan el paquete propio y el upstream', () => {
    const own = planBump(
      { package: '@acme/acme-crm-web', version: '1.0.0', channel: 'beta', mode: 'mr' },
      ACME,
    );
    expect(own).toMatchObject({
      id: 'crm-web',
      alias: '@acme/crm-web',
      releaseUrl: 'https://github.com/acme-org/acme-crm-web/releases/tag/v1.0.0',
    });
    const up = planBump(
      { package: '@josepanz/konnectere-crm-web', version: '1.0.0', channel: 'beta', mode: 'mr' },
      ACME,
    );
    expect(up.releaseUrl).toContain('github.com/josepanz/konnectere-crm-web');
    expect(() =>
      planBump({ package: '@acme/otro', version: '1.0.0', channel: 'beta', mode: 'mr' }, ACME),
    ).toThrow(/@acme\/acme-/);
    const notify = planNotify({
      branch: 'develop',
      pkg: '@acme/acme-crm-web',
      version: '1.0.0',
      released: true,
      texts: ['[mr]'],
      config: ACME,
    });
    expect(notify.action).toBe('dispatch');
  });
  it('parseBumpTitle y channel-guard usan la config', () => {
    expect(parseBumpTitle('chore(mfe): @acme/acme-crm-web 1.0.0', ACME)).toEqual({
      package: '@acme/acme-crm-web',
      version: '1.0.0',
    });
    expect(parseBumpTitle('chore(mfe): @otro/x-web 1.0.0', ACME)).toBeNull();
    const head = { dependencies: { '@acme/crm-web': 'npm:@acme/acme-crm-web@1.0.0-beta.1' } };
    expect(findViolations({ target: 'master', base: {}, head, config: ACME })).toHaveLength(1);
    expect(findViolations({ target: 'master', base: {}, head })).toHaveLength(0);
  });
});
