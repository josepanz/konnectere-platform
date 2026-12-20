// Lectura de un OpenAPI 3.0/3.1 (JSON o YAML, archivo o URL) y normalización de sus schemas a "campos" simples que usa el
// generador `knx:crud`: tipo, formato, enum, requerido, nullable, readOnly/writeOnly, límites y anidados. Solo `$ref` locales.
import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';

const MAX_DEPTH = 3;

/** Texto → documento. JSON si empieza con `{`; si no, YAML. */
export function parseOpenApi(text) {
  const trimmed = text.trim();
  const doc = trimmed.startsWith('{') ? JSON.parse(trimmed) : parseYaml(text);
  const version = String(doc?.openapi ?? '');
  if (!/^3\.[01]\./.test(version)) {
    throw new Error(`se esperaba OpenAPI 3.0 o 3.1 (campo openapi: '${version || 'ausente'}')`);
  }
  if (!doc.paths || typeof doc.paths !== 'object') throw new Error('el OpenAPI no tiene paths');
  return doc;
}

/** Lee el OpenAPI de un archivo o de una URL http(s). */
export async function loadOpenApi(source, { fetchImpl = globalThis.fetch } = {}) {
  if (/^https?:\/\//i.test(source)) {
    const res = await fetchImpl(source, {
      headers: { accept: 'application/json, application/yaml' },
    });
    if (!res.ok) throw new Error(`no se pudo leer ${source}: HTTP ${res.status}`);
    return parseOpenApi(await res.text());
  }
  return parseOpenApi(readFileSync(source, 'utf8'));
}

/** Sigue `$ref` locales (`#/components/...`). Devuelve `{ schema, ref }` (ref = último nombre seguido). */
export function deref(doc, schema) {
  let current = schema;
  let ref;
  let hops = 0;
  while (current?.$ref) {
    hops += 1;
    if (hops > 20) throw new Error(`$ref circular: ${schema.$ref}`);
    if (!String(current.$ref).startsWith('#/'))
      throw new Error(`solo se admiten $ref locales: ${current.$ref}`);
    ref = current.$ref;
    current = current.$ref
      .slice(2)
      .split('/')
      .map((p) => p.replaceAll('~1', '/').replaceAll('~0', '~'))
      .reduce((node, key) => node?.[key], doc);
    if (current === undefined) throw new Error(`$ref inexistente: ${ref}`);
  }
  return { schema: current ?? {}, ref };
}

export const refName = (ref) => ref?.split('/').pop();

/** Combina `allOf` (propiedades y requeridos unidos). */
function mergeAllOf(doc, schema, stack) {
  const out = { ...schema, allOf: undefined, properties: {}, required: [] };
  for (const part of schema.allOf) {
    const { schema: s } = deref(doc, part);
    const flat = s.allOf ? mergeAllOf(doc, s, stack) : s;
    for (const [k, v] of Object.entries(flat)) {
      if (k === 'properties') Object.assign(out.properties, v);
      else if (k === 'required') out.required.push(...v);
      else if (out[k] === undefined) out[k] = v;
    }
  }
  for (const [k, v] of Object.entries(schema.properties ?? {})) out.properties[k] = v;
  out.required.push(...(schema.required ?? []));
  if (!out.type && Object.keys(out.properties).length > 0) out.type = 'object';
  return out;
}

const isNullSchema = (doc, s) => {
  const { schema } = deref(doc, s);
  return schema.type === 'null' || (Array.isArray(schema.type) && schema.type.join() === 'null');
};

/** Resuelve ref/allOf/oneOf/anyOf/tipos 3.1 a un schema plano + nullable. `undefined` = no representable (→ json). */
function flatten(doc, input) {
  const { schema: raw, ref } = deref(doc, input);
  let schema = raw.allOf ? mergeAllOf(doc, raw) : raw;
  let nullable = schema.nullable === true;
  const variants = schema.oneOf ?? schema.anyOf;
  if (variants) {
    const real = variants.filter((v) => !isNullSchema(doc, v));
    nullable ||= real.length < variants.length;
    if (real.length !== 1) return { schema: undefined, nullable, ref };
    const inner = flatten(doc, real[0]);
    return { ...inner, nullable: nullable || inner.nullable, ref: inner.ref ?? ref };
  }
  if (Array.isArray(schema.type)) {
    const types = schema.type.filter((t) => t !== 'null');
    nullable ||= types.length < schema.type.length;
    schema = { ...schema, type: types.length === 1 ? types[0] : undefined };
  }
  if (!schema.type && schema.properties) schema = { ...schema, type: 'object' };
  if (!schema.type && schema.enum) schema = { ...schema, type: 'string' };
  return { schema, nullable, ref };
}

/** Texto humano desde un identificador: `deliveryDate` → `Delivery date`. */
export function humanize(name) {
  const words = String(name)
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[_\-.]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const LIMITS = ['minLength', 'maxLength', 'minimum', 'maximum', 'pattern', 'minItems', 'maxItems'];

function baseField(name, schema, extra) {
  const field = { name, label: schema.title ?? humanize(name), ...extra };
  if (schema.description) field.description = schema.description;
  if (schema.format) field.format = schema.format;
  if (schema.readOnly) field.readOnly = true;
  if (schema.writeOnly) field.writeOnly = true;
  if (schema.default !== undefined) field.default = schema.default;
  for (const key of LIMITS) if (schema[key] !== undefined) field[key] = schema[key];
  if (schema.exclusiveMinimum !== undefined && typeof schema.exclusiveMinimum === 'number')
    field.minimum = schema.exclusiveMinimum;
  return field;
}

/** Sin schema, recursivo o demasiado profundo: se edita como JSON. */
const unrepresentable = (schema, ref, stack, depth) =>
  !schema || (ref !== undefined && stack.includes(ref)) || depth > MAX_DEPTH;

function compositeField(doc, schema, name, { extra, nested }) {
  if (schema.type === 'array') {
    const item = toField(doc, schema.items ?? {}, 'item', nested);
    return baseField(name, schema, { ...extra, type: 'array', item });
  }
  const fields = toFields(doc, schema, nested);
  return baseField(name, schema, { ...extra, type: fields.length ? 'object' : 'json', fields });
}

/**
 * Schema → campo normalizado: `{ name, label, type: string|integer|number|boolean|object|array|json, format?, enum?,
 * required, nullable, readOnly?, writeOnly?, límites, fields? (objeto), item? (array) }`.
 */
export function toField(doc, input, name, { required = false, depth = 0, stack = [] } = {}) {
  const { schema, nullable, ref } = flatten(doc, input ?? {});
  const extra = { required, nullable };
  if (unrepresentable(schema, ref, stack, depth))
    return baseField(name, schema ?? {}, { ...extra, type: 'json' });
  if (schema.enum) {
    const values = schema.enum.filter((v) => v !== null).map(String);
    return baseField(name, schema, { ...extra, type: 'string', enum: values });
  }
  const nested = { depth: depth + 1, stack: ref ? [...stack, ref] : stack };
  if (schema.type === 'object' || schema.type === 'array')
    return compositeField(doc, schema, name, { extra, nested });
  const scalar = ['string', 'integer', 'number', 'boolean'].includes(schema.type);
  return baseField(name, schema, { ...extra, type: scalar ? schema.type : 'json' });
}

/** Propiedades de un schema de objeto → campos. */
export function toFields(doc, input, options = {}) {
  const { schema } = flatten(doc, input ?? {});
  if (!schema?.properties) return [];
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties).map(([name, s]) =>
    toField(doc, s, name, { ...options, required: required.has(name) }),
  );
}

/** Schema JSON de un requestBody/response (`application/json` o `*+json`). */
export function jsonSchemaOf(doc, holder) {
  const { schema: resolved } = deref(doc, holder ?? {});
  const content = resolved.content ?? {};
  const key =
    Object.keys(content).find((k) => k.startsWith('application/json')) ??
    Object.keys(content).find((k) => /\+json|\*\/\*/.test(k));
  return key ? content[key].schema : undefined;
}

/** Nombre del schema detrás de un `$ref` (atravesando `allOf` de un solo elemento). */
export function schemaName(doc, schema) {
  if (!schema) return undefined;
  if (schema.$ref) return refName(schema.$ref);
  if (schema.allOf?.length === 1) return schemaName(doc, schema.allOf[0]);
  return undefined;
}
