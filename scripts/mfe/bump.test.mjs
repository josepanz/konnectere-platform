import { describe, expect, it } from 'vitest';
import { evaluateChecks, isMergeConflict, mergeWithRetry, requiredChecks } from './bump.mjs';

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
