import { describe, expect, it } from 'vitest';
import { describeViolation, findViolations, versionChannel } from './channel-guard.mjs';

const dep = (version) => ({
  dependencies: { '@konnectere/crm-web': `npm:@josepanz/konnectere-crm-web@${version}` },
});

describe('versionChannel', () => {
  it('deduce el canal de la versión', () => {
    expect(versionChannel('1.0.4')).toBe('latest');
    expect(versionChannel('1.0.4-next.1')).toBe('next');
    expect(versionChannel('1.0.4-beta.12')).toBe('beta');
    expect(versionChannel('1.0.4-rc.1')).toBe('rc');
  });
});

describe('findViolations', () => {
  it('master rechaza beta y next, acepta estable', () => {
    expect(
      findViolations({ target: 'master', base: dep('1.0.3'), head: dep('1.0.4-beta.1') }),
    ).toHaveLength(1);
    expect(
      findViolations({ target: 'master', base: dep('1.0.3'), head: dep('1.0.4-next.1') }),
    ).toHaveLength(1);
    expect(findViolations({ target: 'master', base: dep('1.0.3'), head: dep('1.0.4') })).toEqual(
      [],
    );
  });

  it('qa rechaza beta y acepta next y estable', () => {
    expect(
      findViolations({ target: 'qa', base: dep('1.0.3'), head: dep('1.0.4-beta.1') }),
    ).toHaveLength(1);
    expect(findViolations({ target: 'qa', base: dep('1.0.3'), head: dep('1.0.4-next.1') })).toEqual(
      [],
    );
    expect(findViolations({ target: 'qa', base: dep('1.0.3'), head: dep('1.0.4') })).toEqual([]);
  });

  it('develop no tiene restricción', () => {
    expect(
      findViolations({ target: 'develop', base: dep('1.0.3'), head: dep('1.0.4-beta.1') }),
    ).toEqual([]);
  });

  it('sólo reporta lo que el PR cambia', () => {
    expect(
      findViolations({ target: 'master', base: dep('1.0.4-beta.1'), head: dep('1.0.4-beta.1') }),
    ).toEqual([]);
  });

  it('ignora dependencias que no son MFE y MFE nuevos sin versión exacta', () => {
    const head = {
      dependencies: {
        react: '19.0.0-beta.1',
        '@konnectere/ui': 'npm:@josepanz/konnectere-ui@^1.0.2',
      },
    };
    expect(findViolations({ target: 'master', base: {}, head })).toEqual([]);
  });

  it('un MFE agregado en el PR también se valida', () => {
    const v = findViolations({ target: 'master', base: {}, head: dep('2.0.0-beta.3') });
    expect(describeViolation(v[0])).toContain("canal 'beta'");
  });
});
