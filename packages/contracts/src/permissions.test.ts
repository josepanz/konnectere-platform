import { describe, expect, it } from 'vitest';
import { hasPermission, isPermission, type Permission } from './permissions.js';

const granted: Permission[] = ['crm:contacts.read', 'crm:contacts.write'];

describe('hasPermission', () => {
  it('sin requeridos concede', () => {
    expect(hasPermission([], undefined)).toBe(true);
    expect(hasPermission([], [])).toBe(true);
  });
  it('permiso único', () => {
    expect(hasPermission(granted, 'crm:contacts.read')).toBe(true);
    expect(hasPermission(granted, 'admin:users.read')).toBe(false);
  });
  it('modo any (por defecto) y all', () => {
    const required: Permission[] = ['crm:contacts.read', 'admin:users.read'];
    expect(hasPermission(granted, required)).toBe(true);
    expect(hasPermission(granted, required, 'all')).toBe(false);
    expect(hasPermission(granted, ['crm:contacts.read', 'crm:contacts.write'], 'all')).toBe(true);
  });
  it('platform:admin concede todo', () => {
    expect(hasPermission(['platform:admin'], ['admin:users.write'], 'all')).toBe(true);
  });
});

describe('isPermission', () => {
  it('valida formato', () => {
    expect(isPermission('crm:contacts.read')).toBe(true);
    expect(isPermission('platform:admin')).toBe(true);
    expect(isPermission('crm.contacts')).toBe(false);
    expect(isPermission(42)).toBe(false);
  });
});
