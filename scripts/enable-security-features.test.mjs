import { describe, expect, it } from 'vitest';
import { planFor, secretScanningPlan } from './enable-security-features.mjs';

const on = { status: 'enabled' };

describe('secretScanningPlan', () => {
  it('no toca los repos privados', () => {
    expect(secretScanningPlan('o/r', { private: true, security_and_analysis: {} })).toEqual([]);
  });

  it('activa secret scanning y push protection en un repo público', () => {
    const [step] = secretScanningPlan('o/r', { private: false, security_and_analysis: {} });
    expect(step.args).toEqual(['api', '-X', 'PATCH', 'repos/o/r', '--input', '-']);
    expect(JSON.parse(step.input)).toEqual({
      security_and_analysis: {
        secret_scanning: { status: 'enabled' },
        secret_scanning_push_protection: { status: 'enabled' },
      },
    });
  });

  it('es idempotente: no hace nada si ya está activo y completa sólo lo que falta', () => {
    const all = {
      private: false,
      security_and_analysis: { secret_scanning: on, secret_scanning_push_protection: on },
    };
    expect(secretScanningPlan('o/r', all)).toEqual([]);
    const [step] = secretScanningPlan('o/r', {
      private: false,
      security_and_analysis: { secret_scanning: on },
    });
    expect(Object.keys(JSON.parse(step.input).security_and_analysis)).toEqual([
      'secret_scanning_push_protection',
    ]);
  });
});

describe('planFor', () => {
  it('mantiene los pasos base', () => {
    expect(planFor('o/r').map((s) => s.label)).toContain('solo merge commit');
  });
});
