import { describe, expect, it } from 'vitest';
import {
  AUDIT_CODE_PATTERN,
  AUDIT_LOCALES,
  AUDIT_SOURCE_CAPABILITIES,
  diffFields,
  type AuditSourceInfo,
  type DataChange,
} from './audit.js';
import { AUDIT_CODES, defineAuditCodes, isAuditCode, resolveAuditCode } from './audit-codes.js';

describe('catálogo de códigos', () => {
  it('todos los códigos base cumplen el patrón y tienen textos es/en', () => {
    for (const [code, spec] of Object.entries(AUDIT_CODES)) {
      expect(AUDIT_CODE_PATTERN.test(code)).toBe(true);
      for (const locale of AUDIT_LOCALES) {
        expect(spec.name[locale].length).toBeGreaterThan(0);
        expect(spec.description[locale].length).toBeGreaterThan(0);
      }
    }
  });

  it('incluye los códigos de seguridad exigidos', () => {
    for (const code of [
      'LOGIN_SUCCEEDED',
      'LOGIN_FAILED',
      'LOGIN_LOCKED',
      'LOGOUT',
      'PERMISSION_DENIED',
      'NEW_DEVICE',
      'CSRF_REJECTED',
    ]) {
      expect(Object.keys(AUDIT_CODES)).toContain(code);
    }
  });

  it('resuelve textos localizados e interpola el detalle', () => {
    const detail = { resource: 'GET /x', required: 'a:b.c' };
    expect(resolveAuditCode('PERMISSION_DENIED', 'es', detail).description).toBe(
      'Acceso denegado a GET /x: faltan permisos (a:b.c).',
    );
    expect(resolveAuditCode('PERMISSION_DENIED', 'en', detail).name).toBe('Permission denied');
    expect(resolveAuditCode('LOGIN_FAILED', 'es').description).toContain('()');
  });

  it('un código desconocido no falla', () => {
    expect(resolveAuditCode('OTRO', 'en')).toEqual({ code: 'OTRO', name: 'OTRO', description: '' });
    expect(resolveAuditCode('constructor', 'en').name).toBe('constructor');
  });

  it('defineAuditCodes rechaza códigos mal formados', () => {
    const spec = AUDIT_CODES.LOGOUT;
    expect(() => defineAuditCodes({ 'mal-codigo': spec })).toThrow(/inválido/);
    expect(defineAuditCodes({ CRM_X: spec })).toHaveProperty('CRM_X');
    expect(isAuditCode('A_1')).toBe(true);
    expect(isAuditCode('a')).toBe(false);
    expect(isAuditCode(3)).toBe(false);
  });
});

const base: DataChange = {
  source: 'crm-bff',
  seq: 1,
  table: 't',
  recordId: '1',
  operation: 'U',
  audVersion: 2,
  changedColumns: [],
  oldData: null,
  newData: null,
  checksum: null,
  prevSignature: null,
  changeSignature: null,
  actor: 'user:1',
  reason: null,
  traceId: null,
  ip: null,
  userAgent: null,
  at: '2026-01-01T00:00:00.000Z',
};

describe('diffFields', () => {
  it('cambiados y redactados (sin before/after)', () => {
    const diff = diffFields({
      changedColumns: ['name', 'password_hash'],
      oldData: { id: 1, name: 'a' },
      newData: { id: 1, name: 'b' },
    });
    expect(diff).toEqual([
      { field: 'name', kind: 'changed', before: 'a', after: 'b' },
      { field: 'password_hash', kind: 'redacted' },
    ]);
    expect(Object.hasOwn(diff[1] as object, 'before')).toBe(false);
    expect(Object.hasOwn(diff[1] as object, 'after')).toBe(false);
  });
  it('insert es added (sin before) y delete es removed (sin after)', () => {
    const ins = diffFields({
      ...base,
      operation: 'I',
      changedColumns: ['x'],
      newData: { x: 1, y: null },
    });
    expect(ins).toEqual([
      { field: 'x', kind: 'added', after: 1 },
      { field: 'y', kind: 'added', after: null },
    ]);
    const del = diffFields({ ...base, operation: 'D', changedColumns: ['x'], oldData: { x: 1 } });
    expect(del).toEqual([{ field: 'x', kind: 'removed', before: 1 }]);
  });
  it('un null presente es un valor real', () => {
    const d = diffFields({ changedColumns: ['a'], oldData: { a: 1 }, newData: { a: null } });
    expect(d).toEqual([{ field: 'a', kind: 'changed', before: 1, after: null }]);
  });
  it('columna que aparece o desaparece en un update', () => {
    const d = diffFields({ changedColumns: ['a', 'b'], oldData: { b: 1 }, newData: { a: 2 } });
    expect(d.map((x) => x.kind)).toEqual(['added', 'removed']);
  });
});

describe('fuentes de auditoría', () => {
  it('capabilities es un array de valores conocidos', () => {
    const info: AuditSourceInfo = {
      id: 'crm-bff',
      kind: 'internal',
      status: 'up',
      capabilities: ['data', 'verify'],
    };
    expect(info.capabilities.every((c) => AUDIT_SOURCE_CAPABILITIES.includes(c))).toBe(true);
  });
});

describe('estados de fuente', () => {
  it('up, down y disabled', async () => {
    const { AUDIT_SOURCE_STATUSES } = await import('./audit.js');
    expect(AUDIT_SOURCE_STATUSES).toEqual(['up', 'down', 'disabled']);
  });
});
