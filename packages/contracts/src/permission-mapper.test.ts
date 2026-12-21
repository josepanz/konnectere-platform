import { describe, expect, it } from 'vitest';
import { createPermissionMapper, parsePermissionMapConfig } from './permission-mapper.js';

describe('createPermissionMapper', () => {
  it('native conserva los válidos y descarta los demás', () => {
    const mapper = createPermissionMapper();
    const result = mapper.mapWithReport(['crm:contacts.read', 'platform:admin', 'audit:read', 'x']);
    expect(result.permissions).toEqual(['crm:contacts.read', 'platform:admin']);
    expect(result.unmapped).toEqual(['audit:read', 'x']);
  });

  it('colon -> módulo:recurso.acción', () => {
    const mapper = createPermissionMapper({ format: 'colon', module: 'admin' });
    expect(mapper.map(['audit:read', 'Users:Write', 'a:b:c'])).toEqual([
      'admin:audit.read',
      'admin:users.write',
    ]);
  });

  it('dot y scope', () => {
    const dot = createPermissionMapper({ format: 'dot', module: 'admin' });
    expect(dot.map(['audit.read', 'audit.log.export'])).toEqual([
      'admin:audit.read',
      'admin:audit-log.export',
    ]);
    const scope = createPermissionMapper({ format: 'scope', module: 'crm' });
    expect(scope.map(['contacts.read', 'deals:write', 'solo'])).toEqual([
      'crm:contacts.read',
      'crm:deals.write',
    ]);
  });

  it('los formatos no native exigen module', () => {
    expect(() => createPermissionMapper({ format: 'colon' })).toThrow(/module/);
  });

  it('reglas: exacta, regex con grupos, múltiples destinos y la primera gana', () => {
    const mapper = createPermissionMapper({
      format: 'colon',
      module: 'admin',
      rules: [
        { from: 'audit:read', to: 'admin:audit.read' },
        { from: /^orders_(\w+)$/i, to: ['crm:orders.$1', 'crm:orders-list.$1'] },
        { from: 'audit:read', to: 'crm:never.read' },
      ],
    });
    expect(mapper.map(['audit:read', 'ORDERS_write', 'users:read'])).toEqual([
      'admin:audit.read',
      'crm:orders.write',
      'crm:orders-list.write',
      'admin:users.read',
    ]);
  });

  it('una regla con destino inválido no otorga nada', () => {
    const mapper = createPermissionMapper({ rules: [{ from: 'x', to: 'cualquier cosa' }] });
    expect(mapper.mapWithReport(['x'])).toEqual({ permissions: [], unmapped: ['x'] });
  });

  it('roles suman permisos y se deduplican', () => {
    const mapper = createPermissionMapper({
      roles: { editor: ['crm:contacts.read', 'crm:contacts.write'] },
    });
    expect(mapper.map(['crm:contacts.read'], ['editor', 'otro'])).toEqual([
      'crm:contacts.read',
      'crm:contacts.write',
    ]);
  });

  it('platform:admin pasa siempre, aunque haya reglas', () => {
    const mapper = createPermissionMapper({
      format: 'colon',
      module: 'a',
      rules: [{ from: /.*/, to: 'a:x.y' }],
    });
    expect(mapper.map(['platform:admin'])).toEqual(['platform:admin']);
  });

  it('una regex con flag g no arrastra estado entre llamadas', () => {
    const mapper = createPermissionMapper({ rules: [{ from: /^r_(\w+)$/g, to: 'crm:r.$1' }] });
    expect(mapper.map(['r_a'])).toEqual(['crm:r.a']);
    expect(mapper.map(['r_a'])).toEqual(['crm:r.a']);
  });
});

describe('parsePermissionMapConfig', () => {
  it('parsea JSON con regex literal', () => {
    const config = parsePermissionMapConfig(
      JSON.stringify({
        format: 'colon',
        module: 'admin',
        rules: [{ from: '/^o_(.+)$/i', to: 'crm:o.$1' }],
        roles: { r: ['crm:a.b'] },
      }),
    );
    expect(config.rules?.[0]?.from).toBeInstanceOf(RegExp);
    expect(createPermissionMapper(config).map(['O_x'], ['r'])).toEqual(['crm:o.x', 'crm:a.b']);
  });

  it.each([
    ['[]', /objeto/],
    ['{"format":"xml"}', /format inválido/],
    ['{"module":"Bad Mod"}', /module/],
    ['{"rules":{}}', /lista/],
    ['{"rules":[{"from":"/(/","to":"a:b.c"}]}', /regex inválida/],
    ['{"rules":[{"from":"a"}]}', /to inválido/],
    ['{"roles":{"r":"x"}}', /roles\.r/],
  ])('rechaza %s', (json, message) => {
    expect(() => parsePermissionMapConfig(json)).toThrow(message);
  });
});
