import { describe, expect, it } from 'vitest';
import { permissionMapperFromEnv } from './permission-map.js';

describe('permissionMapperFromEnv', () => {
  it('sin variable no hay mapper (compatibilidad)', () => {
    expect(permissionMapperFromEnv({})).toBeUndefined();
    expect(permissionMapperFromEnv({ PERMISSIONS_MAP: '  ' })).toBeUndefined();
  });

  it('acepta JSON en línea', () => {
    const mapper = permissionMapperFromEnv({
      PERMISSIONS_MAP: '{"format":"colon","module":"admin"}',
    });
    expect(mapper?.map(['audit:read'])).toEqual(['admin:audit.read']);
  });

  it('acepta la ruta de un archivo', () => {
    const mapper = permissionMapperFromEnv({ PERMISSIONS_MAP: '/etc/map.json' }, (path) =>
      path === '/etc/map.json' ? '{"roles":{"ops":["crm:contacts.read"]}}' : '',
    );
    expect(mapper?.map([], ['ops'])).toEqual(['crm:contacts.read']);
  });

  it('falla claro con archivo ilegible o configuración inválida', () => {
    expect(() =>
      permissionMapperFromEnv({ PERMISSIONS_MAP: '/nope.json' }, () => {
        throw new Error('ENOENT');
      }),
    ).toThrow(/no se pudo leer/);
    expect(() => permissionMapperFromEnv({ PERMISSIONS_MAP: '{"format":"x"}' })).toThrow(
      /PERMISSIONS_MAP inválido: format/,
    );
  });
});
