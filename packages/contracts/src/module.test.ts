import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineModule, type KonnectereModule } from './module.js';

const valid: KonnectereModule = {
  id: 'crm',
  displayName: 'CRM',
  version: '1.0.0',
  basePath: '/crm',
  navigation: [
    { id: 'contacts', label: 'Contactos', path: '/crm/contacts', permission: 'crm:contacts.read' },
  ],
  routes: { private: [{ path: 'contacts' }] },
  permissions: ['crm:contacts.read'],
};

afterEach(() => vi.unstubAllEnvs());

describe('defineModule', () => {
  it('devuelve el mismo objeto si es válido', () => {
    expect(defineModule(valid)).toBe(valid);
  });
  it('lanza ante un manifest inválido en dev', () => {
    expect(() => defineModule({ ...valid, id: 'CRM!' })).toThrow();
    expect(() => defineModule({ ...valid, permissions: ['mal' as never] })).toThrow();
  });
  it('no valida en producción', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => defineModule({ ...valid, id: 'CRM!' })).not.toThrow();
  });
});
