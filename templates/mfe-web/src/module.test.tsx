import { moduleSchema } from '@konnectere/contracts';
import { describe, expect, it } from 'vitest';
import { {{MODULE_CAMEL}}Module } from './module';

describe('manifest {{MODULE_CAMEL}}Module', () => {
  it('cumple el contrato: id, basePath, rutas relativas y permisos del módulo', () => {
    expect(() => moduleSchema.parse({{MODULE_CAMEL}}Module)).not.toThrow();
    expect({{MODULE_CAMEL}}Module).toMatchObject({ id: '{{MODULE}}', basePath: '/{{MODULE}}' });
    const paths = {{MODULE_CAMEL}}Module.routes.private.map((r) => r.path ?? '(index)');
    expect(paths.every((p) => !p.startsWith('/'))).toBe(true);
    expect(({{MODULE_CAMEL}}Module.permissions ?? []).every((p) => p.startsWith('{{MODULE}}:'))).toBe(true);
  });

  it('la navegación agrupa las pantallas bajo /{{MODULE}}', () => {
    const [group] = {{MODULE_CAMEL}}Module.navigation;
    expect(group?.path).toBe('/{{MODULE}}');
    expect((group?.children ?? []).every((i) => i.path.startsWith('/{{MODULE}}'))).toBe(true);
  });
});
