import { describe, expect, it } from 'vitest';
import {
  evaluateChecks,
  isMergeConflict,
  isMergeStateUnknown,
  isStaleGithub,
  isStaleGitlab,
  mergeWithRetry,
  parseBumpTitle,
  requiredChecks,
  resolveMergeState,
  selectRefreshTargets,
} from './bump.mjs';

const run = (name, status = 'completed', conclusion = 'success') => ({ name, status, conclusion });

describe('evaluateChecks', () => {
  it('con sólo verify y e2e requerido sigue pendiente', () => {
    expect(evaluateChecks([run('verify')], ['verify', 'e2e']).state).toBe('pending');
  });
  it('ok cuando todos los requeridos terminaron', () => {
    expect(evaluateChecks([run('verify'), run('e2e')], ['verify', 'e2e']).state).toBe('ok');
  });
  it('pendiente si algún check sigue corriendo', () => {
    expect(evaluateChecks([run('verify'), run('e2e', 'in_progress', null)], ['verify']).state).toBe(
      'pending',
    );
  });
  it('falla si alguno falló', () => {
    expect(evaluateChecks([run('verify', 'completed', 'failure')]).state).toBe('failed');
  });
  it('sin checks es pendiente', () => {
    expect(evaluateChecks([]).state).toBe('pending');
  });
});

describe('requiredChecks', () => {
  it('por defecto verify, y e2e si el workflow lo define', () => {
    expect(requiredChecks({}, 'jobs:\n  verify:\n  e2e:\n')).toEqual(['verify', 'e2e']);
    expect(requiredChecks({}, 'jobs:\n  verify:\n')).toEqual(['verify']);
  });
  it('MFE_REQUIRED_CHECKS manda', () => {
    expect(requiredChecks({ MFE_REQUIRED_CHECKS: 'a, b' }, '')).toEqual(['a', 'b']);
  });
});

describe('isMergeConflict', () => {
  it('reconoce los fallos de merge por rama desactualizada', () => {
    expect(
      isMergeConflict(
        'Pull request #3 is not mergeable: the merge commit cannot be cleanly created',
      ),
    ).toBe(true);
    expect(isMergeConflict('Head branch is out of date')).toBe(true);
    expect(isMergeConflict('HTTP 401: Bad credentials')).toBe(false);
  });
});

describe('mergeWithRetry', () => {
  const conflict = () => {
    throw new Error('Pull request is not mergeable');
  };
  it('mergea a la primera sin rehacer la rama', async () => {
    const calls = [];
    const res = await mergeWithRetry({
      wait: async () => calls.push('wait'),
      merge: async () => calls.push('merge'),
      rebuild: async () => calls.push('rebuild'),
    });
    expect(res).toBe('merged');
    expect(calls).toEqual(['wait', 'merge']);
  });
  it('ante conflicto rehace la rama, vuelve a esperar y reintenta', async () => {
    const calls = [];
    let n = 0;
    const res = await mergeWithRetry({
      wait: async () => calls.push('wait'),
      merge: async () => {
        calls.push('merge');
        if (++n === 1) conflict();
      },
      rebuild: async () => {
        calls.push('rebuild');
        return 'sha2';
      },
    });
    expect(res).toBe('merged');
    expect(calls).toEqual(['wait', 'merge', 'rebuild', 'wait', 'merge']);
  });
  it('termina sin error si tras el rebase ya no queda nada que hacer', async () => {
    const res = await mergeWithRetry({
      wait: async () => {},
      merge: async () => conflict(),
      rebuild: async () => null,
    });
    expect(res).toBe('noop');
  });
  it('agota los intentos y propaga el error', async () => {
    let rebuilds = 0;
    await expect(
      mergeWithRetry({
        maxAttempts: 3,
        wait: async () => {},
        merge: async () => conflict(),
        rebuild: async () => ++rebuilds,
      }),
    ).rejects.toThrow('not mergeable');
    expect(rebuilds).toBe(2);
  });
  it('un error que no es conflicto no se reintenta', async () => {
    let rebuilds = 0;
    await expect(
      mergeWithRetry({
        wait: async () => {},
        merge: async () => {
          throw new Error('HTTP 403');
        },
        rebuild: async () => ++rebuilds,
      }),
    ).rejects.toThrow('403');
    expect(rebuilds).toBe(0);
  });
});

describe('parseBumpTitle', () => {
  it('extrae paquete y versión del título del bump', () => {
    expect(parseBumpTitle('chore(mfe): @josepanz/konnectere-admin-web 1.2.3-beta.4')).toEqual({
      package: '@josepanz/konnectere-admin-web',
      version: '1.2.3-beta.4',
    });
  });
  it('rechaza títulos que no son de un bump', () => {
    expect(parseBumpTitle('feat: algo')).toBeNull();
    expect(parseBumpTitle('chore(mfe): @otro/pkg 1.0.0')).toBeNull();
    expect(parseBumpTitle(undefined)).toBeNull();
  });
});

describe('estado de mergeabilidad', () => {
  it('GitHub: conflicto o atraso es stale; bloqueado por checks no', () => {
    expect(isStaleGithub({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })).toBe(true);
    expect(isStaleGithub({ mergeable: 'MERGEABLE', mergeStateStatus: 'BEHIND' })).toBe(true);
    expect(isStaleGithub({ mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN' })).toBe(false);
    expect(isStaleGithub({ mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED' })).toBe(false);
  });
  it('GitLab: has_conflicts o need_rebase es stale', () => {
    expect(isStaleGitlab({ has_conflicts: true })).toBe(true);
    expect(isStaleGitlab({ detailed_merge_status: 'need_rebase' })).toBe(true);
    expect(isStaleGitlab({ has_conflicts: false, detailed_merge_status: 'mergeable' })).toBe(false);
  });
  it('detecta el estado sin calcular', () => {
    expect(isMergeStateUnknown({ mergeable: 'UNKNOWN' })).toBe(true);
    expect(isMergeStateUnknown({ detailed_merge_status: 'checking' })).toBe(true);
    expect(isMergeStateUnknown({ mergeable: 'MERGEABLE' })).toBe(false);
  });
});

describe('resolveMergeState', () => {
  it('reintenta mientras venga UNKNOWN y devuelve el estado resuelto', async () => {
    const states = [
      { mergeable: 'UNKNOWN' },
      { mergeable: 'UNKNOWN' },
      { mergeable: 'CONFLICTING' },
    ];
    let calls = 0;
    const result = await resolveMergeState(() => states[calls++], {
      delayMs: 0,
      sleep: async () => {},
    });
    expect(result.mergeable).toBe('CONFLICTING');
    expect(calls).toBe(3);
  });
  it('se rinde tras los intentos y devuelve el último estado', async () => {
    let calls = 0;
    const result = await resolveMergeState(
      () => {
        calls += 1;
        return { mergeable: 'UNKNOWN' };
      },
      { attempts: 3, sleep: async () => {} },
    );
    expect(result.mergeable).toBe('UNKNOWN');
    expect(calls).toBe(3);
  });
});

describe('selectRefreshTargets', () => {
  const title = 'chore(mfe): @josepanz/konnectere-auth-web 1.0.0-beta.2';
  const pr = (over) => ({
    number: 7,
    branch: 'mfe/auth-web-1.0.0-beta.2',
    title,
    body: '',
    stale: true,
    ...over,
  });
  it('elige los bumps en conflicto con paquete y versión del título', () => {
    expect(selectRefreshTargets([pr()])).toEqual([
      {
        number: 7,
        branch: 'mfe/auth-web-1.0.0-beta.2',
        package: '@josepanz/konnectere-auth-web',
        version: '1.0.0-beta.2',
      },
    ]);
  });
  it('ignora los que están al día, de otras ramas, sin título válido o en auto-merge', () => {
    expect(
      selectRefreshTargets([
        pr({ stale: false }),
        pr({ branch: 'feat/otra' }),
        pr({ title: 'docs: x' }),
        pr({ body: 'Modo: `auto-merge`' }),
      ]),
    ).toEqual([]);
  });
});
