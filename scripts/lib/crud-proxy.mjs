// `proxy-routes.yaml` del BFF proxy desde el modelo CRUD: una ruta por operación, permiso `<module>:<recurso>.<acción>`,
// tipo de cada path param (uuid|int|slug|pattern), `query` y `bodyAllowlist` (propiedades no readOnly del schema) y scope
// M2M sugerido. Las rutas van en un bloque administrado; lo escrito a mano fuera del bloque se respeta y gana.
import { parse as parseYaml } from 'yaml';

const PLAIN = /^[A-Za-z_/][A-Za-z0-9_./-]*$/;
const RESERVED = new Set(['true', 'false', 'null', 'yes', 'no', 'on', 'off', '~']);

export const beginMarker = (module) => `# knx:generated:begin ${module}`;
export const endMarker = (module) => `# knx:generated:end ${module}`;

/** Escalar YAML seguro para el parser real y para el subconjunto de bff-kit (sin escapes). */
export function yamlScalar(value) {
  const text = String(value);
  if (PLAIN.test(text) && !RESERVED.has(text.toLowerCase())) return text;
  if (text.includes("'")) throw new Error(`valor no representable en proxy-routes.yaml: ${text}`);
  return `'${text}'`;
}

const flowList = (values) => `[${values.map(yamlScalar).join(', ')}]`;
const paramName = (name) => name.replaceAll(/[^A-Za-z0-9_]/g, '_').replace(/^[^A-Za-z]+/, 'p');

/** `/api/orders/{id}` → `/api/orders/:id`. */
export function toProxyPath(openapiPath) {
  return openapiPath
    .split('/')
    .map((s) => (s.startsWith('{') && s.endsWith('}') ? `:${paramName(s.slice(1, -1))}` : s))
    .join('/');
}

function bodyFields(op) {
  return op?.body ? op.body.fields.map((f) => f.name) : undefined;
}

/** Rutas (objetos) de un recurso. */
export function routesOf(resource, module) {
  const perm = (action) => `${module}:${resource.id}.${action}`;
  const { ops, upstream, idParam } = resource;
  const collection = `/${resource.id}`;
  const param = idParam ? paramName(idParam.param) : undefined;
  const item = param ? `${collection}/:${param}` : undefined;
  const itemUpstream = upstream.item ? toProxyPath(upstream.item) : undefined;
  const params = param ? { [param]: idParam.type } : undefined;
  const read = `${resource.id}:read`;
  const write = `${resource.id}:write`;
  const routes = [];
  const mutation = (op, { method, path, upstreamPath, action }) => {
    const fields = bodyFields(op);
    const audit = op.body?.fields.filter((f) => f.enum).map((f) => f.name) ?? [];
    routes.push({
      method,
      path,
      upstreamPath,
      ...(params && path === item ? { params } : {}),
      permission: perm(action),
      scope: write,
      // bodyAllowlist es obligatorio en mutaciones (bff-kit falla al arrancar sin él): sin schema, [] (solo {} o vacío).
      bodyAllowlist: fields ?? [],
      ...(fields ? {} : { noSchema: true }),
      ...(audit.length ? { auditFields: audit } : {}),
    });
  };
  if (ops.list)
    routes.push({
      method: 'GET',
      path: collection,
      upstreamPath: toProxyPath(upstream.collection),
      permission: perm('read'),
      scope: read,
      ...(ops.list.query.length ? { query: ops.list.query } : {}),
    });
  if (ops.get && item)
    routes.push({
      method: 'GET',
      path: item,
      upstreamPath: itemUpstream,
      params,
      permission: perm('read'),
      scope: read,
    });
  if (ops.create)
    mutation(ops.create, {
      method: 'POST',
      path: collection,
      upstreamPath: toProxyPath(upstream.collection),
      action: 'create',
    });
  if (ops.update && item)
    mutation(ops.update, {
      method: ops.update.method,
      path: item,
      upstreamPath: itemUpstream,
      action: 'update',
    });
  if (ops.delete && item)
    routes.push({
      method: 'DELETE',
      path: item,
      upstreamPath: itemUpstream,
      params,
      permission: perm('delete'),
      scope: write,
    });
  return routes;
}

function paramsYaml(params) {
  const lines = ['    params:'];
  for (const [name, type] of Object.entries(params)) {
    if (typeof type === 'string') lines.push(`      ${name}: ${type}`);
    else
      lines.push(
        `      ${name}:`,
        `        pattern: '${String(type.pattern).replaceAll("'", '')}'`,
      );
    if (typeof type !== 'string' && type.pattern.includes("'"))
      throw new Error(`patrón con comilla simple no soportado en proxy-routes.yaml (${name})`);
  }
  return lines;
}

/** Una ruta → líneas YAML (dentro de `routes:`). */
export function routeYaml(route) {
  const lines = [
    `  - method: ${route.method}`,
    `    path: ${yamlScalar(route.path)}`,
    `    upstreamPath: ${yamlScalar(route.upstreamPath)}`,
  ];
  if (route.params) lines.push(...paramsYaml(route.params));
  lines.push(`    permission: '${route.permission}'`, `    scope: '${route.scope}'`);
  if (route.query) lines.push(`    query: ${flowList(route.query)}`);
  if (route.bodyAllowlist) lines.push(`    bodyAllowlist: ${flowList(route.bodyAllowlist)}`);
  if (route.noSchema)
    lines.push(
      '    # sin schema de cuerpo en el OpenAPI: bodyAllowlist vacío; declarar los campos a mano fuera de este bloque',
    );
  if (route.auditFields) lines.push(`    auditFields: ${flowList(route.auditFields)}`);
  return lines;
}

const shape = (method, path) => `${method} ${path.replaceAll(/:[A-Za-z0-9_]+/g, ':')}`;

/** Rutas declaradas a mano (fuera del bloque administrado) de un proxy-routes.yaml existente. */
export function manualRoutes(text, module) {
  const outside = stripBlock(text, module);
  const data = outside.trim() ? parseYaml(outside) : null;
  const list = Array.isArray(data) ? data : (data?.routes ?? []);
  return new Set(
    (list ?? []).flatMap((r) =>
      [r.method].flat().map((m) => shape(String(m).toUpperCase(), String(r.path))),
    ),
  );
}

function stripBlock(text, module) {
  const lines = text.split(/\r?\n/);
  const begin = lines.findIndex((l) => l.trim().startsWith(beginMarker(module)));
  const end = lines.findIndex((l) => l.trim().startsWith(endMarker(module)));
  if (begin < 0 || end < begin) return text;
  return [...lines.slice(0, begin), ...lines.slice(end + 1)].join('\n');
}

/** Bloque administrado del módulo. Las rutas que ya existen a mano (mismo método y forma de path) se omiten. */
export function proxyBlock(model, module, manual = new Set()) {
  const lines = [
    `  ${beginMarker(module)} — no editar: pnpm knx:crud --proxy (lo escrito fuera del bloque gana)`,
  ];
  for (const resource of model.resources) {
    for (const route of routesOf(resource, module)) {
      if (manual.has(shape(route.method, route.path))) {
        lines.push(`  # ${route.method} ${route.path}: declarada a mano, se respeta`);
        continue;
      }
      lines.push(...routeYaml(route));
    }
  }
  lines.push(`  ${endMarker(module)}`);
  return lines;
}

const FILE_HEADER = [
  '# knx:generated — rutas del BFF proxy generadas desde el OpenAPI con `pnpm knx:crud --proxy`.',
  '# Lo que no figura acá responde 404 (allowlist). Se pueden agregar rutas a mano fuera del bloque administrado.',
];

export const EXAMPLE_BEGIN = '# knx:example:begin';
export const EXAMPLE_END = '# knx:example:end';

/** Quita el bloque de rutas de ejemplo de la plantilla (`# knx:example:begin` … `end`), si está. */
export function stripExample(text) {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  const begin = lines.findIndex((l) => l.trim().startsWith(EXAMPLE_BEGIN));
  const end = lines.findIndex((l, i) => i > begin && l.trim().startsWith(EXAMPLE_END));
  if (begin < 0 || end < 0) return text;
  return [...lines.slice(0, begin), ...lines.slice(end + 1)].join('\n');
}

/**
 * Contenido nuevo de `proxy-routes.yaml` (crea el archivo o reemplaza/agrega el bloque del módulo). Las rutas de ejemplo
 * de la plantilla (bloque `knx:example`) se eliminan: no compiten con las generadas.
 */
export function renderProxyRoutes(existing, model, module) {
  if (existing !== undefined && /^\s*[[{]/.test(existing))
    throw new Error('proxy-routes en JSON: --proxy solo actualiza proxy-routes.yaml');
  if (existing === undefined || existing.trim() === '')
    return [...FILE_HEADER, 'routes:', ...proxyBlock(model, module), ''].join('\n');
  const current = stripExample(existing);
  const block = proxyBlock(model, module, manualRoutes(current, module));
  const lines = current.replaceAll('\r\n', '\n').trimEnd().split('\n');
  const begin = lines.findIndex((l) => l.trim().startsWith(beginMarker(module)));
  const end = lines.findIndex((l) => l.trim().startsWith(endMarker(module)));
  if (begin >= 0 && end > begin)
    return [...lines.slice(0, begin), ...block, ...lines.slice(end + 1), ''].join('\n');
  const routesAt = lines.findIndex((l) => /^routes:\s*(#.*)?$/.test(l));
  if (routesAt < 0) throw new Error('proxy-routes.yaml sin clave `routes:` de primer nivel');
  const next = lines.findIndex((l, i) => i > routesAt && /^\S/.test(l) && !l.startsWith('#'));
  const at = next < 0 ? lines.length : next;
  return [...lines.slice(0, at), ...block, ...lines.slice(at), ''].join('\n');
}
