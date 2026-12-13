import { describe, expect, it } from 'vitest';
import {
  compareSemver,
  computeDrift,
  newestForChannel,
  registeredMfes,
  renderIssueBody,
} from './drift.mjs';

const BETA = '1.2.0-beta.1';
const STABLE = '1.2.0';

describe('compareSemver', () => {
  it('ordena versiones y prerrelease', () => {
    expect(compareSemver(STABLE, '1.10.0')).toBeLessThan(0);
    expect(compareSemver('1.2.0-beta.2', '1.2.0-beta.10')).toBeLessThan(0);
    expect(compareSemver(BETA, STABLE)).toBeLessThan(0);
    expect(compareSemver(STABLE, STABLE)).toBe(0);
    expect(compareSemver('2.0.0', '1.9.9')).toBeGreaterThan(0);
  });

  it('compara prerrelease: numéricos antes que alfanuméricos y más campos gana', () => {
    expect(compareSemver('1.2.0-1', '1.2.0-beta')).toBeLessThan(0);
    expect(compareSemver('1.2.0-beta', '1.2.0-1')).toBeGreaterThan(0);
    expect(compareSemver('1.2.0-alpha', '1.2.0-beta')).toBeLessThan(0);
    expect(compareSemver('1.2.0-beta', '1.2.0-alpha')).toBeGreaterThan(0);
    expect(compareSemver('1.2.0-beta', '1.2.0-beta.1')).toBeLessThan(0);
    expect(compareSemver('1.2.0-beta.1', '1.2.0-beta')).toBeGreaterThan(0);
    expect(compareSemver(STABLE, BETA)).toBeGreaterThan(0);
    expect(compareSemver(BETA, BETA)).toBe(0);
  });
});

describe('registeredMfes', () => {
  it('toma sólo los alias @konnectere/*-web con spec npm:', () => {
    const list = registeredMfes({
      dependencies: {
        '@konnectere/crm-web': 'npm:@josepanz/konnectere-crm-web@1.2.0-beta.1',
        '@konnectere/ui': 'npm:@josepanz/konnectere-ui@^1.0.1',
        react: '19.3.0',
      },
    });
    expect(list).toEqual([
      {
        alias: '@konnectere/crm-web',
        pkg: '@josepanz/konnectere-crm-web',
        installed: BETA,
        spec: 'npm:@josepanz/konnectere-crm-web@1.2.0-beta.1',
      },
    ]);
  });
});

describe('registeredMfes (alias npm)', () => {
  it('ignora specs que no son un alias npm de un paquete con scope', () => {
    const list = registeredMfes({
      dependencies: {
        '@konnectere/a-web': '^1.0.0',
        '@konnectere/b-web': 'npm:sin-scope@1.0.0',
        '@konnectere/c-web': 'npm:@josepanz@1.0.0',
        '@konnectere/d-web': 'npm:@josepanz/konnectere-d-web',
      },
    });
    expect(list).toEqual([]);
  });
});

describe('computeDrift', () => {
  const row = { pkg: '@josepanz/konnectere-crm-web', alias: '@konnectere/crm-web' };
  it('marca atraso sólo si la instalada es menor que el dist-tag', () => {
    const drift = computeDrift([
      { ...row, branch: 'develop', installed: BETA, tagVersion: '1.2.0-beta.3' },
      { ...row, branch: 'qa', installed: '1.2.0-next.5', tagVersion: '1.2.0-next.5' },
      { ...row, branch: 'master', installed: '1.3.0', tagVersion: STABLE },
      { ...row, branch: 'master', installed: '1.0.0', tagVersion: undefined },
    ]);
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatchObject({ branch: 'develop', channel: 'beta' });
    expect(renderIssueBody(drift, '2026-12-14')).toContain('1.2.0-beta.3');
  });
});

describe('newestForChannel', () => {
  const tags = { beta: '1.0.4-beta.2', next: '1.0.4-next.1', latest: '1.0.4' };

  it('un canal detrás de la estable resuelve a la estable', () => {
    expect(newestForChannel(tags, 'next')).toEqual({ version: '1.0.4', tag: 'latest' });
    expect(newestForChannel(tags, 'beta')).toEqual({ version: '1.0.4', tag: 'latest' });
    expect(newestForChannel(tags, 'latest')).toEqual({ version: '1.0.4', tag: 'latest' });
  });

  it('un canal por delante de la estable se queda con el suyo', () => {
    const ahead = { beta: '1.1.0-beta.1', next: '1.0.5-next.2', latest: '1.0.4' };
    expect(newestForChannel(ahead, 'beta')).toEqual({ version: '1.1.0-beta.1', tag: 'beta' });
    expect(newestForChannel(ahead, 'next')).toEqual({ version: '1.0.5-next.2', tag: 'next' });
  });

  it('beta toma next si es más nuevo que beta y latest', () => {
    expect(
      newestForChannel({ beta: '1.0.5-beta.1', next: '1.0.5-next.1', latest: '1.0.4' }, 'beta'),
    ).toEqual({
      version: '1.0.5-next.1',
      tag: 'next',
    });
  });

  it('tolera dist-tags ausentes y canales desconocidos', () => {
    expect(newestForChannel({ latest: '2.0.0' }, 'beta')).toEqual({
      version: '2.0.0',
      tag: 'latest',
    });
    expect(newestForChannel({ beta: '1.0.0-beta.1' }, 'latest')).toBeUndefined();
    expect(newestForChannel(undefined, 'next')).toBeUndefined();
    expect(newestForChannel(tags, 'otro')).toBeUndefined();
  });
});
