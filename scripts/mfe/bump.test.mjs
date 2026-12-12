import { describe, expect, it } from 'vitest';
import { evaluateChecks, requiredChecks } from './bump.mjs';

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
