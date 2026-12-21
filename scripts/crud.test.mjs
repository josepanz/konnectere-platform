import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  compileRoutes,
  matchRoute,
  parseRoutes,
  parseYamlSubset,
} from '../packages/bff-kit/src/proxy/routes.ts';
import { parseArgs, plan, resolveOptions, run } from './crud.mjs';
import { buildModel } from './lib/crud-model.mjs';
import { parseOpenApi } from './lib/crud-openapi.mjs';
import { renderProxyRoutes, routeYaml, routesOf } from './lib/crud-proxy.mjs';
import { HEADER } from './lib/crud-web.mjs';

const FIXTURE = resolve(import.meta.dirname, 'fixtures/crud/acme-openapi.yaml');
const doc = parseOpenApi(readFileSync(FIXTURE, 'utf8'));
const model = buildModel(doc);
const byId = (id) => model.resources.find((r) => r.id === id);
const UUID = '0192d1a4-7b1e-7c3a-9f00-1234567890ab';

describe('modelo desde el OpenAPI', () => {
  it('detecta los recursos de primer nivel y omite los anidados', () => {
    expect(model.resources.map((r) => r.id)).toEqual(['customers', 'orders', 'products']);
    expect(model.basePath).toBe('/api');
  });

  it('orders: paginación por página, orden con prefijo, búsqueda y filtros', () => {
    const list = byId('orders').ops.list;
    expect(list.pagination).toEqual({
      style: 'page',
      pageParam: 'page',
      sizeParam: 'size',
      base: 1,
      pageSize: 20,
    });
    expect(list.sort).toMatchObject({
      param: 'sort',
      style: 'prefix',
      fields: ['createdAt', 'total'],
    });
    expect(list.searchParam).toBe('q');
    expect(list.filters.map((f) => [f.name, f.enum ?? f.format])).toEqual([
      ['status', ['DRAFT', 'CONFIRMED', 'SHIPPED', 'CANCELLED']],
      ['customerId', 'uuid'],
    ]);
    expect(list.response).toEqual({ itemsKey: 'items', totalKey: 'total' });
  });

  it('customers: cursor con `data`/`nextCursor`; products: sin paginación', () => {
    expect(byId('customers').ops.list.pagination.style).toBe('cursor');
    expect(byId('customers').ops.list.response).toEqual({
      itemsKey: 'data',
      cursorKey: 'nextCursor',
    });
    expect(byId('products').ops.list.pagination.style).toBe('none');
    expect(byId('products').ops.list.response.itemsKey).toBeNull();
  });

  it('tipo del id por recurso (uuid, int, patrón) y operaciones presentes', () => {
    expect(byId('orders').idParam).toEqual({ param: 'id', type: 'uuid', field: 'id' });
    expect(byId('customers').idParam).toEqual({ param: 'customerId', type: 'int', field: 'id' });
    expect(byId('products').idParam.type).toEqual({ pattern: '[A-Z]{3}-[0-9]{4}' });
    expect(Object.keys(byId('products').ops).sort()).toEqual(['create', 'get', 'list', 'update']);
    expect(byId('orders').ops.update.method).toBe('PATCH');
    expect(byId('customers').ops.update.method).toBe('PUT');
  });

  it('allOf, readOnly, writeOnly, nullable 3.1 y anidados', () => {
    const order = byId('orders');
    const field = (name) => order.entity.find((f) => f.name === name);
    expect(field('number')).toMatchObject({ readOnly: true, required: true, label: 'Número' });
    expect(field('note')).toMatchObject({ type: 'string', nullable: true, maxLength: 2000 });
    expect(field('shippingAddress').fields.map((f) => [f.name, f.required])).toEqual([
      ['street', true],
      ['city', true],
      ['zip', false],
    ]);
    expect(field('lines')).toMatchObject({ type: 'array', item: { type: 'object' } });
    const create = order.ops.create.body.fields.map((f) => f.name);
    expect(create).toEqual([
      'customerId',
      'status',
      'deliveryDate',
      'note',
      'shippingAddress',
      'lines',
    ]);
    expect(order.ops.create.body.fields.filter((f) => f.required).map((f) => f.name)).toEqual([
      'customerId',
      'status',
    ]);
    expect(byId('products').entity.map((f) => f.name)).not.toContain('secret');
    expect(byId('products').ops.create.body.fields.map((f) => f.name)).toContain('secret');
  });

  it('subconjunto de recursos y error con los disponibles', () => {
    expect(buildModel(doc, { resources: ['orders'] }).resources.map((r) => r.id)).toEqual([
      'orders',
    ]);
    expect(() => buildModel(doc, { resources: ['invoices'] })).toThrow(
      /invoices.*hay: orders, customers, products/,
    );
  });

  it('OpenAPI 3.0 en JSON: nullable, oneOf con null, offset, sortBy+order y totalElements', () => {
    const v30 = parseOpenApi(
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'acme', version: '1' },
        paths: {
          '/v1/invoices': {
            get: {
              parameters: [
                { name: 'offset', in: 'query', schema: { type: 'integer' } },
                { name: 'limit', in: 'query', schema: { type: 'integer' } },
                { name: 'sortBy', in: 'query', schema: { type: 'string' } },
                { name: 'order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
              ],
              responses: {
                200: {
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        properties: {
                          content: {
                            type: 'array',
                            items: { $ref: '#/components/schemas/Invoice' },
                          },
                          totalElements: { type: 'integer' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        components: {
          schemas: {
            Invoice: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                memo: { type: 'string', nullable: true },
                ref: { oneOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] },
              },
            },
          },
        },
      }),
    );
    const [invoices] = buildModel(v30).resources;
    expect(invoices.typeName).toBe('Invoice');
    expect(invoices.ops.list.pagination).toMatchObject({
      style: 'offset',
      offsetParam: 'offset',
      sizeParam: 'limit',
    });
    expect(invoices.ops.list.sort).toMatchObject({
      param: 'sortBy',
      dirParam: 'order',
      style: 'pair',
    });
    expect(invoices.ops.list.response).toEqual({ itemsKey: 'content', totalKey: 'totalElements' });
    expect(invoices.entity.find((f) => f.name === 'memo').nullable).toBe(true);
    expect(invoices.entity.find((f) => f.name === 'ref')).toMatchObject({
      format: 'uuid',
      nullable: true,
    });
    expect(invoices.upstream.collection).toBe('/v1/invoices');
  });

  it('rechaza lo que no es OpenAPI 3', () => {
    expect(() => parseOpenApi('swagger: "2.0"\npaths: {}')).toThrow(/OpenAPI 3.0 o 3.1/);
  });
});

describe('proxy-routes.yaml', () => {
  const yaml = renderProxyRoutes(undefined, model, 'acme');

  it('lo compila el ProxyModule real de bff-kit (deny-by-default, tipos de params)', () => {
    const routes = compileRoutes(parseRoutes(yaml));
    expect(routes).toHaveLength(14);
    expect(parseYamlSubset(yaml)).toEqual(parseYaml(yaml));
    const match = (method, path) => matchRoute(routes, method, path);
    const orders = match('PATCH', `/orders/${UUID}`);
    expect(orders.kind).toBe('match');
    expect(orders.route.permissions).toEqual(['acme:orders.update']);
    expect(orders.route.spec).toMatchObject({
      upstreamPath: '/api/orders/:id',
      scope: 'orders:write',
      bodyAllowlist: ['status', 'deliveryDate', 'note'],
      auditFields: ['status'],
    });
    expect(match('GET', '/orders/1').kind).toBe('bad-param');
    expect(match('GET', '/customers/12').kind).toBe('match');
    expect(match('GET', '/customers/abc').kind).toBe('bad-param');
    expect(match('GET', '/products/ABC-1234').kind).toBe('match');
    expect(match('GET', '/products/abc').kind).toBe('bad-param');
    expect(match('DELETE', '/products/ABC-1234').kind).toBe('method-not-allowed');
    expect(match('GET', '/customers/12/addresses').kind).toBe('not-found');
    expect(match('GET', '/orders').route.spec.query).toEqual([
      'page',
      'size',
      'sort',
      'q',
      'status',
      'customerId',
    ]);
    expect(match('POST', '/products').route.spec.bodyAllowlist).toEqual([
      'sku',
      'name',
      'price',
      'stock',
      'secret',
    ]);
    for (const r of routes)
      expect(r.permissions[0]).toMatch(
        /^acme:(orders|customers|products)\.(read|create|update|delete)$/,
      );
  });

  it('agrega el bloque a un archivo existente, respeta rutas a mano y es idempotente', () => {
    const manual = [
      '# rutas propias',
      'routes:',
      '  - { method: GET, path: /health-extra, upstreamPath: /status, authenticatedOnly: true }',
      '  - method: DELETE',
      '    path: /orders/:orderId',
      '    params: { orderId: uuid }',
      "    permission: 'acme:orders.admin'",
      '',
    ].join('\n');
    const first = renderProxyRoutes(manual, model, 'acme');
    expect(first).toContain('# DELETE /orders/:id: declarada a mano, se respeta');
    expect(
      first.startsWith('# rutas propias\nroutes:\n  - { method: GET, path: /health-extra'),
    ).toBe(true);
    expect(renderProxyRoutes(first, model, 'acme')).toBe(first);
    const routes = compileRoutes(parseRoutes(first));
    expect(matchRoute(routes, 'DELETE', `/orders/${UUID}`).route.permissions).toEqual([
      'acme:orders.admin',
    ]);
    const fewer = renderProxyRoutes(first, buildModel(doc, { resources: ['products'] }), 'acme');
    expect(fewer).not.toContain('/api/orders');
    expect(fewer).toContain('/health-extra');
  });

  it('reemplaza las rutas de ejemplo de la plantilla bff-proxy (bloque knx:example)', () => {
    const template = readFileSync(
      resolve(import.meta.dirname, '../templates/bff-proxy/proxy-routes.yaml'),
      'utf8',
    ).replaceAll('{{MODULE}}', 'acme');
    // La plantilla sola es válida para el ProxyModule (rutas de ejemplo dentro del bloque).
    expect(compileRoutes(parseRoutes(template)).length).toBeGreaterThan(0);
    const first = renderProxyRoutes(template, model, 'acme');
    expect(first).not.toContain('# knx:example:begin');
    expect(first).not.toContain('declarada a mano');
    expect(first).toContain('# knx:generated:begin acme');
    const routes = compileRoutes(parseRoutes(first));
    expect(routes).toHaveLength(14);
    expect(matchRoute(routes, 'POST', '/orders').route.spec.bodyAllowlist).not.toEqual([
      'customerId',
      'items',
      'note',
    ]);
    expect(renderProxyRoutes(first, model, 'acme')).toBe(first);
  });

  it('toda mutación lleva bodyAllowlist; sin schema de cuerpo, [] (compila con bff-kit)', () => {
    for (const route of compileRoutes(parseRoutes(yaml)))
      if (route.methods.some((m) => ['POST', 'PUT', 'PATCH'].includes(m)))
        expect(Array.isArray(route.spec.bodyAllowlist)).toBe(true);
    const resource = {
      id: 'tickets',
      ops: { create: {}, update: { method: 'PUT' } },
      upstream: { collection: '/api/tickets', item: '/api/tickets/{id}' },
      idParam: { param: 'id', type: 'uuid' },
    };
    const routes = routesOf(resource, 'acme');
    expect(routes.map((r) => r.bodyAllowlist)).toEqual([[], []]);
    const lines = routeYaml(routes[0]);
    expect(lines).toContain('    bodyAllowlist: []');
    expect(lines.join('\n')).toContain('sin schema de cuerpo en el OpenAPI: bodyAllowlist vacío');
    const generated = `routes:\n${routes.flatMap(routeYaml).join('\n')}\n`;
    expect(compileRoutes(parseRoutes(generated))).toHaveLength(2);
  });

  it('no toca un proxy-routes en JSON', () => {
    expect(() => renderProxyRoutes('{"routes": []}', model, 'acme')).toThrow(/JSON/);
  });
});

describe('knx:crud (CLI)', () => {
  let out;
  const logs = [];
  const log = (line) => logs.push(line);
  const args = (...extra) => [
    '--openapi',
    FIXTURE,
    '--module',
    'acme',
    '--resources',
    'all',
    '--out',
    out,
    ...extra,
  ];

  beforeEach(() => {
    out = mkdtempSync(join(tmpdir(), 'knx-crud-'));
    logs.length = 0;
  });
  afterEach(() => rmSync(out, { recursive: true, force: true }));

  it('parseArgs: --proxy con o sin valor, flags desconocidos', () => {
    expect(parseArgs(['--proxy', '--check']).proxy).toBe(true);
    expect(parseArgs(['--proxy', '../acme-orders-bff']).proxy).toBe('../acme-orders-bff');
    expect(() => parseArgs(['--nope'])).toThrow(/desconocido/);
    expect(() => resolveOptions({ out: '.', openapi: 'x', module: 'Acme' })).toThrow(/--module/);
    expect(() => resolveOptions({ out: '.', openapi: 'x', module: 'acme', lang: 'es,fr' })).toThrow(
      /fr/,
    );
  });

  it('genera, --check pasa, detecta cambios y nunca pisa overrides', async () => {
    expect(await run(args('--proxy'), { log })).toBe(0);
    const gen = (rel) => join(out, 'src/generated', rel);
    for (const rel of [
      'index.ts',
      'messages.ts',
      '_kit/list-view.tsx',
      'orders/resource.ts',
      'orders/orders.test.tsx',
      'proxy-routes.yaml',
    ])
      expect(existsSync(gen(rel)), rel).toBe(true);
    expect(readFileSync(gen('orders/types.ts'), 'utf8').startsWith(HEADER)).toBe(true);
    expect(readFileSync(gen('orders/orders.overrides.tsx'), 'utf8')).not.toContain('knx:generated');

    expect(await run(['--check', '--out', out], { log })).toBe(0);
    writeFileSync(
      gen('orders/orders.overrides.tsx'),
      'export const overrides = { columns: [] };\n',
    );
    writeFileSync(gen('orders/types.ts'), `${HEADER}\nexport {};\n`);
    writeFileSync(gen('orders/old.ts'), `${HEADER}\nexport {};\n`);
    expect(await run(['--check', '--out', out], { log })).toBe(1);
    expect(logs.at(-1)).toMatch(
      /desactualizado: src\/generated\/orders\/types\.ts[\s\S]*sobra: src\/generated\/orders\/old\.ts/,
    );

    expect(await run(args('--proxy'), { log })).toBe(0);
    expect(readFileSync(gen('orders/orders.overrides.tsx'), 'utf8')).toBe(
      'export const overrides = { columns: [] };\n',
    );
    expect(existsSync(gen('orders/old.ts'))).toBe(false);
    expect(await run(['--check', '--out', out], { log })).toBe(0);
  });

  it('no pisa un archivo propio sin cabecera en src/generated', async () => {
    expect(await run(args(), { log })).toBe(0);
    writeFileSync(join(out, 'src/generated/orders/types.ts'), 'export type Mine = 1;\n');
    await expect(run(args(), { log })).rejects.toThrow(/no tiene la cabecera/);
    expect(await run(args('--force'), { log })).toBe(0);
  });

  it('--proxy <repo> actualiza el proxy-routes.yaml del BFF', async () => {
    const bff = mkdtempSync(join(tmpdir(), 'knx-crud-bff-'));
    try {
      writeFileSync(
        join(bff, 'proxy-routes.yaml'),
        'routes:\n  - { method: GET, path: /ping, upstreamPath: /ping, authenticatedOnly: true }\n',
      );
      expect(await run(args('--resources', 'orders', '--proxy', bff), { log })).toBe(0);
      const text = readFileSync(join(bff, 'proxy-routes.yaml'), 'utf8');
      expect(compileRoutes(parseRoutes(text)).map((r) => `${r.methods[0]} ${r.spec.path}`)).toEqual(
        [
          'GET /ping',
          'GET /orders',
          'GET /orders/:id',
          'POST /orders',
          'PATCH /orders/:id',
          'DELETE /orders/:id',
        ],
      );
      expect(await run(['--check', '--out', out, '--proxy', bff], { log })).toBe(0);
    } finally {
      rmSync(bff, { recursive: true, force: true });
    }
  });

  it('snapshot del código generado por recurso, catálogo e índice', async () => {
    const options = resolveOptions({
      out: '/web',
      openapi: FIXTURE,
      module: 'acme',
      lang: 'es,en',
    });
    const { files } = await plan({ ...options, proxy: true }, { doc });
    const pick = (rel) => files.find((f) => f.rel.replaceAll('\\', '/') === rel)?.content;
    for (const rel of [
      'src/generated/orders/types.ts',
      'src/generated/orders/resource.ts',
      'src/generated/products/resource.ts',
      'src/generated/customers/routes.tsx',
      'src/generated/messages.ts',
      'src/generated/index.ts',
      'src/generated/proxy-routes.yaml',
    ])
      expect(pick(rel)).toMatchSnapshot(rel);
    const messages = pick('src/generated/messages.ts');
    expect(messages).toContain("'orders.enums.status.CONFIRMED': 'Confirmed'");
    expect(messages).toContain("'crud.validation.required': 'Este campo es obligatorio.'");
    expect(messages).toContain("'customers.fields.name': 'Razón social'");
  });
});
