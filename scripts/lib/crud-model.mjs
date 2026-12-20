// Del OpenAPI normalizado a un modelo de recursos CRUD: qué operaciones hay (list/get/create/update/delete), cómo pagina,
// ordena, busca y filtra el listado, el id y su tipo, y los campos de la entidad y de los cuerpos de alta/edición.
import { deref, humanize, jsonSchemaOf, schemaName, toField, toFields } from './crud-openapi.mjs';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const PARAM = /^\{([^}]+)\}$/;

const CURSOR_NAMES = ['cursor', 'after', 'pagetoken', 'page_token', 'continuationtoken'];
const PAGE_NAMES = ['page', 'pagenumber', 'page_number', 'pageindex', 'pageno'];
const OFFSET_NAMES = ['offset', 'skip', 'start'];
const SIZE_NAMES = [
  'size',
  'pagesize',
  'page_size',
  'limit',
  'perpage',
  'per_page',
  'take',
  'count',
];
const SORT_NAMES = ['sort', 'sortby', 'sort_by', 'orderby', 'order_by', 'ordering'];
const DIR_NAMES = ['sortdir', 'sort_dir', 'direction', 'order', 'sortorder', 'sort_order', 'dir'];
const SEARCH_NAMES = ['q', 'search', 'query', 'term', 'keyword', 'keywords', 'text'];
const ITEMS_KEYS = ['items', 'data', 'content', 'results', 'records', 'rows', 'list', 'elements'];
const TOTAL_KEYS = ['total', 'totalElements', 'totalCount', 'totalItems', 'count', 'totalResults'];
const CURSOR_KEYS = [
  'nextCursor',
  'next_cursor',
  'nextPageToken',
  'next_page_token',
  'cursor',
  'next',
];
const MAX_FILTERS = 6;

/** `orderItems` / `order_items` → `order-items` (id de recurso y de permiso). */
export function kebab(text) {
  return String(text)
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2')
    .split(/[^A-Za-z0-9]/)
    .filter(Boolean)
    .join('-')
    .toLowerCase();
}

export const pascal = (text) =>
  kebab(text)
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');

export const camel = (text) => {
  const p = pascal(text);
  return p.charAt(0).toLowerCase() + p.slice(1);
};

export function singular(word) {
  if (/ies$/i.test(word)) return word.slice(0, -3) + 'y';
  if (/(ss|us)$/i.test(word)) return word;
  if (/(x|ch|sh|ses)$/i.test(word) && /es$/i.test(word)) return word.slice(0, -2);
  return word.endsWith('s') ? word.slice(0, -1) : word;
}

/** Base del path de `servers[0].url` (el proxy la antepone al path del upstream). */
export function serverBasePath(doc) {
  const url = doc.servers?.[0]?.url;
  if (!url) return '';
  let path = /^https?:\/\//i.test(url) ? new URL(url).pathname : url;
  while (path.endsWith('/')) path = path.slice(0, -1);
  return path;
}

/** Parámetros efectivos de una operación (los del path, pisados por los de la operación). */
function paramsOf(doc, pathItem, op) {
  const all = new Map();
  for (const p of [...(pathItem.parameters ?? []), ...(op.parameters ?? [])]) {
    const { schema } = deref(doc, p);
    all.set(`${schema.in}:${schema.name}`, schema);
  }
  return [...all.values()];
}

/** Tipo de un path param para el proxy: uuid | int | slug | { pattern }. */
export function paramType(doc, param) {
  const field = toField(doc, param?.schema ?? {}, param?.name ?? 'id');
  if (field.format === 'uuid') return 'uuid';
  if (field.type === 'integer') return 'int';
  if (field.pattern) return { pattern: field.pattern.replace(/^\^/, '').replace(/\$$/, '') };
  return 'slug';
}

function findPaths(doc) {
  const collections = new Map();
  for (const [path, item] of Object.entries(doc.paths)) {
    const segments = path.split('/').filter(Boolean);
    const last = segments.at(-1);
    if (!last || segments.some((s) => PARAM.test(s))) continue;
    const id = kebab(last);
    if (collections.has(id))
      throw new Error(`recurso '${id}' ambiguo: ${collections.get(id).path} y ${path}`);
    collections.set(id, { id, path, item, segment: last });
  }
  for (const c of collections.values()) {
    const itemPath = Object.keys(doc.paths).find((p) => {
      const rest = p.slice(c.path.replace(/\/$/, '').length);
      return p.startsWith(c.path) && /^\/\{[^}/]+\}\/?$/.test(rest);
    });
    if (itemPath) Object.assign(c, { itemPath, itemItem: doc.paths[itemPath] });
  }
  return collections;
}

const lower = (p) => p.name.toLowerCase();
const pick = (params, names) => params.find((p) => names.includes(lower(p)));

function paginationOf(doc, params) {
  const size = pick(params, SIZE_NAMES);
  const sizeSchema = size ? toField(doc, size.schema ?? {}, size.name) : {};
  const maxSize = sizeSchema.maximum;
  const pageSize = Math.min(sizeSchema.default ?? 20, maxSize ?? Infinity);
  const cursor = pick(params, CURSOR_NAMES);
  if (cursor) return { style: 'cursor', cursorParam: cursor.name, sizeParam: size?.name, pageSize };
  const page = pick(params, PAGE_NAMES);
  if (page) {
    const base = toField(doc, page.schema ?? {}, page.name).minimum === 0 ? 0 : 1;
    return { style: 'page', pageParam: page.name, sizeParam: size?.name, base, pageSize };
  }
  const offset = pick(params, OFFSET_NAMES);
  if (offset) return { style: 'offset', offsetParam: offset.name, sizeParam: size?.name, pageSize };
  return { style: 'none', pageSize: 20 };
}

function sortOf(doc, params) {
  const sort = pick(params, SORT_NAMES);
  if (!sort) return undefined;
  const values = toField(doc, sort.schema ?? {}, sort.name).enum ?? [];
  const dir = pick(
    params,
    DIR_NAMES.filter((n) => n !== lower(sort)),
  );
  let style = 'prefix';
  if (dir) style = 'pair';
  else if (values.some((v) => /,(asc|desc)$/i.test(v))) style = 'comma';
  const fields = [
    ...new Set(values.map((v) => v.replace(/^[-+]/, '').replace(/[,:](asc|desc)$/i, ''))),
  ];
  return { param: sort.name, dirParam: dir?.name, style, fields };
}

function listOf(doc, collection, pathParamsSkip) {
  const op = collection.item.get;
  if (!op) return undefined;
  const params = paramsOf(doc, collection.item, op).filter((p) => p.in === 'query');
  const pagination = paginationOf(doc, params);
  const sort = sortOf(doc, params);
  const search = pick(params, SEARCH_NAMES);
  const used = new Set(
    [pagination.cursorParam, pagination.pageParam, pagination.offsetParam, pagination.sizeParam]
      .concat([sort?.param, sort?.dirParam, search?.name])
      .filter(Boolean),
  );
  const filters = params
    .filter((p) => !used.has(p.name) && !pathParamsSkip.has(p.name))
    .map((p) => ({ ...toField(doc, p.schema ?? {}, p.name), label: humanize(p.name) }))
    .filter((f) => ['string', 'integer', 'number', 'boolean'].includes(f.type))
    .slice(0, MAX_FILTERS);
  const response = listResponse(doc, op);
  return {
    query: params.map((p) => p.name),
    pagination,
    ...(sort ? { sort } : {}),
    ...(search ? { searchParam: search.name } : {}),
    filters,
    response,
  };
}

function okResponse(op) {
  const codes = Object.keys(op?.responses ?? {}).filter((c) => /^2\d\d$/.test(c));
  return codes.sort()[0] ? op.responses[codes.sort()[0]] : undefined;
}

function listResponse(doc, op) {
  const schema = jsonSchemaOf(doc, okResponse(op));
  if (!schema) return { itemsKey: null, itemSchema: undefined };
  const { schema: s } = deref(doc, schema);
  if (s.type === 'array' || s.items) return { itemsKey: null, itemSchema: s.items };
  const props = toFields(doc, schema);
  const props0 = Object.fromEntries(props.map((f) => [f.name, f]));
  const itemsKey =
    ITEMS_KEYS.find((k) => props0[k]?.type === 'array') ??
    props.find((f) => f.type === 'array')?.name ??
    null;
  const raw = deref(doc, schema).schema.properties ?? {};
  const totalKey = TOTAL_KEYS.find((k) => ['integer', 'number'].includes(props0[k]?.type));
  const cursorKey = CURSOR_KEYS.find((k) => props0[k]?.type === 'string');
  return {
    itemsKey,
    ...(totalKey ? { totalKey } : {}),
    ...(cursorKey ? { cursorKey } : {}),
    itemSchema: itemsKey ? deref(doc, raw[itemsKey]).schema.items : undefined,
  };
}

function bodyOf(doc, op) {
  const schema = jsonSchemaOf(doc, op?.requestBody);
  if (!schema) return undefined;
  return {
    schemaName: schemaName(doc, schema),
    fields: toFields(doc, schema).filter((f) => !f.readOnly),
  };
}

function entityOf(doc, c, list) {
  const getOp = c.itemItem?.get;
  const getSchema = getOp ? jsonSchemaOf(doc, okResponse(getOp)) : undefined;
  const schema =
    getSchema ?? list?.response.itemSchema ?? jsonSchemaOf(doc, c.item.post?.requestBody);
  const name = schemaName(doc, schema) ?? pascal(singular(c.segment));
  return { name, fields: schema ? toFields(doc, schema).filter((f) => !f.writeOnly) : [] };
}

function idOf(doc, c, entityFields) {
  const segment = c.itemPath.split('/').filter(Boolean).at(-1);
  const name = PARAM.exec(segment)[1];
  const ops = METHODS.map((m) => c.itemItem[m]).filter(Boolean);
  const param = ops
    .flatMap((op) => paramsOf(doc, c.itemItem, op))
    .find((p) => p.in === 'path' && p.name === name);
  const names = entityFields.map((f) => f.name);
  const field = [name, 'id'].find((n) => names.includes(n)) ?? name;
  return { param: name, type: paramType(doc, param ?? { name }), field };
}

function itemOps(doc, c) {
  if (!c.itemItem) return {};
  const it = c.itemItem;
  const updateMethod = it.patch ? 'PATCH' : it.put ? 'PUT' : undefined;
  return {
    ...(it.get ? { get: { method: 'GET' } } : {}),
    ...(updateMethod
      ? {
          update: {
            method: updateMethod,
            ...(it.put && it.patch ? { alsoPut: true } : {}),
            body: bodyOf(doc, it[updateMethod.toLowerCase()]),
          },
        }
      : {}),
    ...(it.delete ? { delete: { method: 'DELETE' } } : {}),
  };
}

function buildResource(doc, c, basePath) {
  const list = listOf(doc, c, new Set());
  const entity = entityOf(doc, c, list);
  const ops = {
    ...(list ? { list: { method: 'GET', ...list, response: stripSchema(list.response) } } : {}),
    ...(c.item.post ? { create: { method: 'POST', body: bodyOf(doc, c.item.post) } } : {}),
    ...itemOps(doc, c),
  };
  const id = c.itemPath ? idOf(doc, c, entity.fields) : undefined;
  return {
    id: c.id,
    typeName: pascal(entity.name),
    label: { plural: humanize(c.segment), singular: humanize(singular(c.segment)) },
    upstream: {
      collection: basePath + c.path,
      ...(c.itemPath ? { item: basePath + c.itemPath } : {}),
    },
    ...(id ? { idParam: id } : {}),
    entity: entity.fields,
    ops,
  };
}

function stripSchema({ itemSchema: _ignored, ...rest }) {
  return rest;
}

/**
 * Modelo de los recursos pedidos (`all` = todos los de primer nivel). Un recurso es un path de colección sin parámetros
 * (`/orders`) y, si existe, su path de ítem (`/orders/{id}`). Los anidados (`/customers/{id}/addresses`) no se generan.
 */
export function buildModel(doc, { resources = 'all', upstreamPrefix } = {}) {
  const found = findPaths(doc);
  const basePath = upstreamPrefix ?? serverBasePath(doc);
  const wanted = resources === 'all' || resources.includes?.('all') ? [...found.keys()] : resources;
  const missing = wanted.filter((r) => !found.has(r));
  if (missing.length) {
    throw new Error(
      `recursos inexistentes en el OpenAPI: ${missing.join(', ')} (hay: ${[...found.keys()].join(', ')})`,
    );
  }
  return {
    title: doc.info?.title ?? '',
    basePath,
    resources: [...new Set(wanted)].sort().map((id) => buildResource(doc, found.get(id), basePath)),
  };
}
