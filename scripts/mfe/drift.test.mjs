import { describe, expect, it } from 'vitest';
import { compareSemver, computeDrift, registeredMfes, renderIssueBody } from './drift.mjs';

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
