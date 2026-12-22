import { describe, expect, it } from 'vitest';
import {
  buildUpstreamPath,
  compileRoutes,
  matchRoute,
  parseRoutes,
  parseYamlSubset,
  safeSegments,
  type ProxyRouteSpec,
} from './routes.js';

const YAML = `
# Rutas expuestas del sistema acme
routes:
  - { method: GET, path: /orders, upstreamPath: /api/orders, permission: orders:orders.read, query: [page, size] }
  - method: GET
    path: /orders/:id
    upstreamPath: /api/orders/:id
    params: { id: uuid }
    permission: orders:orders.read
  - method: [PUT, PATCH]
    path: /orders/:id
    upstreamPath: /api/orders/:id
    params:
      id: uuid
    permission: [orders:orders.write, orders:orders.admin]
    permissionMode: all
    bodyAllowlist: [status, note]
    auditFields: [status]
    maxBodyBytes: 2048
    scope: "orders:write" # scope M2M
  - { method: GET, path: /files/*, upstreamPath: /blobs/*, authenticatedOnly: true }
`;

describe('parseYamlSubset / parseRoutes', () => {
  it('parsea flow maps, bloques, listas y comentarios', () => {
    const routes = parseRoutes(YAML);
    expect(routes).toHaveLength(4);
    expect(routes[0]).toMatchObject({ method: 'GET', path: '/orders', query: ['page', 'size'] });
    expect(routes[1]).toMatchObject({ params: { id: 'uuid' }, permission: 'orders:orders.read' });
    expect(routes[2]).toMatchObject({
      method: ['PUT', 'PATCH'],
      permission: ['orders:orders.write', 'orders:orders.admin'],
      permissionMode: 'all',
      maxBodyBytes: 2048,
      scope: 'orders:write',
      params: { id: 'uuid' },
    });
    expect(routes[3]).toMatchObject({ authenticatedOnly: true });
  });

  it('acepta JSON (lista u objeto con routes)', () => {
    const spec = [{ method: 'GET', path: '/a', authenticatedOnly: true }];
    expect(parseRoutes(JSON.stringify(spec))).toEqual(spec);
    expect(parseRoutes(JSON.stringify({ routes: spec }))).toEqual(spec);
  });

  it('rechaza formas inválidas y tabuladores', () => {
    expect(() => parseRoutes('foo: bar')).toThrow(/lista de rutas/);
    expect(() => parseYamlSubset('a:\n\tb: 1')).toThrow(/tabulaciones/);
    expect(parseYamlSubset('')).toBeNull();
  });
});

describe('compileRoutes', () => {
  const ok: ProxyRouteSpec = { method: 'GET', path: '/a/:id', permission: 'a:b.read' };

  it('deny-by-default: exige permiso o authenticatedOnly', () => {
    expect(() => compileRoutes([{ method: 'GET', path: '/a' }])).toThrow(/no declara permission/);
    expect(() =>
      compileRoutes([{ method: 'GET', path: '/a', authenticatedOnly: true }]),
    ).not.toThrow();
  });

  it('valida método, path, permiso, parámetros y duplicados', () => {
    expect(() => compileRoutes([{ ...ok, method: 'TRACE' as 'GET' }])).toThrow(/method/);
    expect(() => compileRoutes([{ ...ok, path: 'a' }])).toThrow(/empezar con/);
    expect(() => compileRoutes([{ ...ok, path: '/a/*/b' }])).toThrow(/al final/);
    expect(() => compileRoutes([{ ...ok, path: '/a/../b' }])).toThrow(/segmento inválido/);
    expect(() => compileRoutes([{ ...ok, permission: 'admin' }])).toThrow(/permiso inválido/);
    expect(() => compileRoutes([{ ...ok, upstreamPath: '/x/:otro' }])).toThrow(/no está en path/);
    expect(() => compileRoutes([{ ...ok, params: { id: 'xx' as 'uuid' } }])).toThrow(
      /tipo de parámetro/,
    );
    expect(() => compileRoutes([{ ...ok, params: { id: { pattern: '(' } } }])).toThrow(
      /patrón inválido/,
    );
    expect(() => compileRoutes([ok, ok])).toThrow(/duplicada/);
  });

  it('BOPLA: POST/PUT/PATCH exigen bodyAllowlist ([] sin cuerpo) o bodyPassthrough explícito', () => {
    const write: ProxyRouteSpec = { method: 'POST', path: '/a', permission: 'a:b.write' };
    expect(() => compileRoutes([write])).toThrow(/POST \/a requiere bodyAllowlist/);
    expect(() => compileRoutes([{ ...write, method: ['PUT', 'PATCH'] }])).toThrow(/PUT\/PATCH/);
    expect(() => compileRoutes([{ ...write, bodyAllowlist: [] }])).not.toThrow();
    expect(() => compileRoutes([{ ...write, method: 'DELETE' }])).not.toThrow();
    expect(() =>
      compileRoutes([{ ...write, bodyAllowlist: 'note' as unknown as string[] }]),
    ).toThrow(/lista de nombres/);
    expect(() =>
      compileRoutes([{ ...write, bodyAllowlist: ['a'], bodyPassthrough: true }]),
    ).toThrow(/excluyentes/);
    expect(() =>
      compileRoutes([{ ...write, bodyPassthrough: 'si' as unknown as boolean }]),
    ).toThrow(/true o false/);
    const warnings: string[] = [];
    compileRoutes([{ ...write, bodyPassthrough: true }], { warn: (m) => warnings.push(m) });
    expect(warnings).toEqual([
      'POST /a: bodyPassthrough sin bodyAllowlist (el cuerpo se reenvía sin filtrar)',
    ]);
  });
});

describe('matchRoute', () => {
  const routes = compileRoutes(parseRoutes(YAML));
  const UUID = '3b241101-e2bb-4255-8caf-4136c566a962';

  it('coincide con parámetros validados y arma el path del upstream codificado', () => {
    const m = matchRoute(routes, 'GET', `/orders/${UUID}`);
    expect(m.kind).toBe('match');
    if (m.kind === 'match')
      expect(buildUpstreamPath(m.route, m.params, m.rest)).toBe(`/api/orders/${UUID}`);
  });

  it('404 para lo no declarado y 405 con Allow para otro método', () => {
    expect(matchRoute(routes, 'GET', '/admin').kind).toBe('not-found');
    expect(matchRoute(routes, 'GET', '/orders/x/y').kind).toBe('not-found');
    expect(matchRoute(routes, 'DELETE', `/orders/${UUID}`)).toEqual({
      kind: 'method-not-allowed',
      allow: ['GET', 'PUT', 'PATCH'],
    });
  });

  it('IDOR: un parámetro que no cumple su tipo se rechaza antes de reenviar', () => {
    expect(matchRoute(routes, 'GET', '/orders/1')).toEqual({ kind: 'bad-param', name: 'id' });
    expect(matchRoute(routes, 'GET', `/orders/${UUID}x`)).toEqual({
      kind: 'bad-param',
      name: 'id',
    });
  });

  it('traversal y ambigüedades: ..  %2e%2e %2f \\ NUL // vacíos', () => {
    for (const path of [
      '/orders/../admin',
      '/orders/%2e%2e/x',
      '/orders/a%2fb',
      '/orders/a%5cb',
      '/orders/%00',
      '/orders//x',
      '/files/a/../b',
      '/orders/%zz',
    ]) {
      expect(matchRoute(routes, 'GET', path).kind, path).toBe('bad-path');
    }
    expect(safeSegments('/a/b/')).toEqual(['a', 'b']);
    expect(safeSegments('a')).toBeUndefined();
  });

  it('comodín final: valida cada segmento y lo reenvía codificado', () => {
    const m = matchRoute(routes, 'GET', '/files/2026/a.pdf');
    expect(m.kind).toBe('match');
    if (m.kind === 'match')
      expect(buildUpstreamPath(m.route, m.params, m.rest)).toBe('/blobs/2026/a.pdf');
    expect(matchRoute(routes, 'GET', '/files').kind).toBe('not-found');
    expect(matchRoute(routes, 'GET', '/files/a b').kind).toBe('bad-path');
  });
});
