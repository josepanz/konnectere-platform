// Código del MFE que genera `knx:crud` en `src/generated/`: el kit compartido (`_kit/`, copiado de templates/crud/kit), y
// por recurso tipos TS, descriptor (campos, paginación, permisos), cliente, páginas, rutas lazy, mocks MSW y tests.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMessages } from './crud-messages.mjs';
import { camel, pascal } from './crud-model.mjs';

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'templates', 'crud');
export const HEADER =
  '// knx:generated — no editar: se regenera con `pnpm knx:crud` (personalizar en *.overrides.tsx)';
const TITLE_FIELDS = [
  'name',
  'title',
  'label',
  'displayName',
  'number',
  'code',
  'sku',
  'email',
  'username',
];
const SCALAR = new Set(['string', 'integer', 'number', 'boolean']);
const MAX_COLUMNS = 6;

export const RESOURCE_TEMPLATES = {
  'list-page.tsx': 'list-page.tsx',
  'detail-page.tsx': 'detail-page.tsx',
  'form-page.tsx': 'form-page.tsx',
  'edit-page.tsx': 'edit-page.tsx',
  'routes.tsx': 'routes.tsx',
  'mocks.ts': 'mocks.ts',
  'resource.test.tsx': (id) => `${id}.test.tsx`,
};

function fill(text, r) {
  const res = camel(r.id);
  return text
    .replaceAll('__Res__', pascal(r.id))
    .replaceAll('__res__', res)
    .replaceAll('__Type__', r.typeName)
    .replaceAll('__file__', r.id);
}

/** Campo del modelo → spec del kit (sin textos: van al catálogo i18n). */
export function toSpec(f) {
  const { name, label: _label, description, ...rest } = f;
  const spec = { name, ...rest };
  if (spec.fields) spec.fields = spec.fields.map(toSpec);
  if (spec.item) spec.item = toSpec(spec.item);
  if (description) spec.help = true;
  if (!spec.required) delete spec.required;
  if (!spec.nullable) delete spec.nullable;
  return spec;
}

function titleField(r) {
  const strings = r.entity.filter((f) => f.type === 'string' && !f.enum);
  return (
    TITLE_FIELDS.find((n) => strings.some((f) => f.name === n)) ??
    strings.find((f) => f.format !== 'uuid' && f.format !== 'date-time')?.name ??
    r.idParam?.field ??
    r.entity[0]?.name ??
    'id'
  );
}

function columnsOf(r, title) {
  const visible = (f) =>
    (SCALAR.has(f.type) || (f.type === 'array' && f.item?.enum)) && !f.writeOnly;
  const rest = r.entity.filter((f) => visible(f) && f.name !== title);
  const nonId = rest.filter((f) => !(f.name === r.idParam?.field && f.format === 'uuid'));
  return [title, ...nonId.map((f) => f.name)].slice(0, MAX_COLUMNS);
}

const EMPTY_LIST = { pagination: { style: 'none', pageSize: 20 }, filters: [], response: {} };

function listSpec(list = EMPTY_LIST) {
  const { response } = list;
  return {
    pagination: list.pagination,
    ...(list.sort ? { sort: list.sort } : {}),
    ...(list.searchParam ? { searchParam: list.searchParam } : {}),
    filters: list.filters.map(toSpec),
    itemsKey: response.itemsKey ?? null,
    ...(response.totalKey ? { totalKey: response.totalKey } : {}),
    ...(response.cursorKey ? { cursorKey: response.cursorKey } : {}),
  };
}

function permissionsOf(r, module) {
  const perm = (action) => `${module}:${r.id}.${action}`;
  const out = { read: perm('read') };
  for (const action of ['create', 'update', 'delete'])
    if (r.ops[action]) out[action] = perm(action);
  return out;
}

/** Descriptor del recurso (lo que el kit necesita en runtime). */
export function descriptorOf(r, { module, basePath }) {
  const { ops } = r;
  const title = titleField(r);
  return {
    id: r.id,
    module,
    apiPath: `/${r.id}`,
    routePath: `${basePath}/${r.id}`,
    idField: r.idParam?.field ?? 'id',
    idType: r.idParam?.type ?? 'slug',
    titleField: title,
    permissions: permissionsOf(r, module),
    operations: {
      list: Boolean(ops.list),
      get: Boolean(ops.get),
      create: Boolean(ops.create),
      update: ops.update?.method ?? false,
      delete: Boolean(ops.delete),
    },
    list: listSpec(ops.list),
    entity: r.entity.map(toSpec),
    columns: columnsOf(r, title),
    createFields: (ops.create?.body?.fields ?? []).map(toSpec),
    updateFields: (ops.update?.body?.fields ?? []).map(toSpec),
  };
}

// ------------------------------------------------------------------------------------------ tipos TS

const quoteKey = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

export function tsType(f) {
  let t;
  if (f.alias) t = f.alias;
  else if (f.enum) t = f.enum.map((v) => JSON.stringify(v)).join(' | ');
  else if (f.type === 'string') t = 'string';
  else if (f.type === 'integer' || f.type === 'number') t = 'number';
  else if (f.type === 'boolean') t = 'boolean';
  else if (f.type === 'array') t = `Array<${tsType(f.item ?? { type: 'json' })}>`;
  else if (f.type === 'object') t = `{ ${(f.fields ?? []).map(member).join(' ')} }`;
  else t = 'unknown';
  return f.nullable && t !== 'unknown' ? `${t} | null` : t;
}

const member = (f) => `${quoteKey(f.name)}${f.required ? '' : '?'}: ${tsType(f)};`;

/** Alias de tipo para los enums de primer nivel (`OrderStatus`), compartidos por entidad y cuerpos. */
function enumAliases(r, groups) {
  const aliases = new Map();
  for (const f of groups.flat()) {
    const values = f.enum ?? f.item?.enum;
    if (values && !aliases.has(f.name))
      aliases.set(f.name, { name: `${r.typeName}${pascal(f.name)}`, values });
  }
  const withAlias = (f) => {
    const alias = aliases.get(f.name)?.name;
    if (f.enum) return { ...f, alias };
    return f.item?.enum ? { ...f, item: { ...f.item, alias } } : f;
  };
  return { aliases, withAlias };
}

function typesFile(r) {
  const groups = [r.entity, r.ops.create?.body?.fields ?? [], r.ops.update?.body?.fields ?? []];
  const { aliases, withAlias } = enumAliases(r, groups);
  const block = (name, doc, fields) =>
    `/** ${doc} */\nexport interface ${name} {\n${fields.map((f) => `  ${member(withAlias(f))}`).join('\n')}\n}\n`;
  const parts = [...aliases.values()].map(
    (a) => `export type ${a.name} = ${a.values.map((v) => JSON.stringify(v)).join(' | ')};\n`,
  );
  parts.push(block(r.typeName, `${r.label.singular} (respuesta del upstream).`, r.entity));
  if (r.ops.create?.body)
    parts.push(block(`${r.typeName}Create`, 'Cuerpo del alta.', r.ops.create.body.fields));
  if (r.ops.update?.body)
    parts.push(block(`${r.typeName}Update`, 'Cuerpo de la edición.', r.ops.update.body.fields));
  return parts.join('\n');
}

function resourceFile(r, descriptor) {
  const res = camel(r.id);
  return [
    "import type { TFunction } from '@konnectere/ui';",
    "import { resourceClient } from '../_kit/client';",
    "import { withOverrides, type ResourceDescriptor } from '../_kit/descriptor';",
    "import { buildFormSchema } from '../_kit/values';",
    `import { overrides } from './${r.id}.overrides';`,
    `import type { ${r.typeName} } from './types';`,
    '',
    `/** ${r.label.plural}: descriptor derivado del OpenAPI (upstream ${r.upstream.collection}). */`,
    `export const ${res}Descriptor: ResourceDescriptor = ${JSON.stringify(descriptor, null, 2)};`,
    '',
    `export const ${res}Resource = withOverrides<${r.typeName}>(${res}Descriptor, overrides);`,
    `export const ${res}Client = resourceClient<${r.typeName}>(${res}Resource);`,
    '',
    '/** Schemas zod del formulario (alta y edición) derivados del OpenAPI. */',
    `export const create${r.typeName}Schema = (t: TFunction) => buildFormSchema(${res}Resource.createFields, t);`,
    `export const update${r.typeName}Schema = (t: TFunction) => buildFormSchema(${res}Resource.updateFields, t);`,
    '',
  ].join('\n');
}

function messagesFile(model, { module, langs, defaultLang }) {
  const imports = model.resources.map(
    (r) => `import { overrides as ${camel(r.id)}Overrides } from './${r.id}/${r.id}.overrides';`,
  );
  const catalog = buildMessages(model.resources, langs);
  return [
    "import { defineMessages } from '@konnectere/ui';",
    "import { mergeMessages } from './_kit/merge';",
    ...imports,
    '',
    `export const CRUD_MODULE = ${JSON.stringify(module)};`,
    `export const DEFAULT_LOCALE = ${JSON.stringify(defaultLang)};`,
    '',
    `const generated = ${JSON.stringify(catalog, null, 2)};`,
    '',
    '/** Catálogo i18n de las pantallas generadas (los overrides de cada recurso pisan sus claves). */',
    `export const crudMessages = defineMessages(\`\${CRUD_MODULE}-crud\`, mergeMessages(generated, [${model.resources.map((r) => `${camel(r.id)}Overrides.messages`).join(', ')}]));`,
    '',
  ].join('\n');
}

function indexFile(model, descriptors) {
  const lines = [
    "import type { ModuleContext, NavItem, Permission } from '@konnectere/contracts';",
    "import type { RouteObject } from 'react-router';",
    "import { setCrudHttp } from './_kit/http';",
    "import { crudText, setCrudLocale } from './_kit/i18n';",
    ...model.resources.flatMap((r) => [`import { ${camel(r.id)}Routes } from './${r.id}/routes';`]),
    '',
    '/** Rutas privadas (relativas al basePath) de las pantallas generadas: sumarlas a `routes.private` del manifest. */',
    `export const generatedRoutes: RouteObject[] = [${model.resources.map((r) => `...${camel(r.id)}Routes`).join(', ')}];`,
    '',
    '/** Permisos que usan las pantallas generadas (para `permissions` del manifest). */',
    `export const GENERATED_PERMISSIONS: readonly Permission[] = ${JSON.stringify(descriptors.flatMap((d) => Object.values(d.permissions)))};`,
    '',
    '/** Entradas de navegación (una por recurso con listado), en el idioma actual. */',
    'export function generatedNavigation(locale?: string): NavItem[] {',
    `  return ${JSON.stringify(
      descriptors
        .filter((d) => d.operations.list)
        .map((d, i) => ({
          id: `${d.module}-${d.id}`,
          key: `nav.${d.id}`,
          path: d.routePath,
          permission: d.permissions.read,
          order: i + 1,
        })),
    )}.map(({ key, ...item }) => ({ ...item, permission: item.permission as Permission, label: crudText(key, locale) }));`,
    '}',
    '',
    '/** Llamar desde `init(ctx)` del manifest: cliente HTTP e idioma del shell. */',
    'export function initGenerated(ctx: ModuleContext): void {',
    '  setCrudHttp(ctx.http);',
    '  setCrudLocale(ctx.i18n?.locale);',
    '}',
    '',
    "export { crudMessages, CRUD_MODULE } from './messages';",
    ...model.resources.map(
      (r) => `export { ${camel(r.id)}Client, ${camel(r.id)}Resource } from './${r.id}/resource';`,
    ),
    ...model.resources.map((r) => `export type * from './${r.id}/types';`),
    '',
  ];
  return lines.join('\n');
}

const withHeader = (content) => `${HEADER}\n${content}`;

/**
 * Plan de archivos del MFE: `[{ rel, content, generated }]`. `generated: false` = override (solo se crea si falta).
 * `rel` es relativo a la raíz del repo web.
 */
export function planWeb(model, options) {
  const files = [];
  const add = (rel, content, generated = true) =>
    files.push({
      rel: `src/generated/${rel}`,
      content: generated ? withHeader(content) : content,
      generated,
    });
  for (const name of readdirSync(join(TEMPLATES, 'kit')).sort()) {
    add(`_kit/${name}`, readFileSync(join(TEMPLATES, 'kit', name), 'utf8'));
  }
  const descriptors = [];
  for (const r of model.resources) {
    const descriptor = descriptorOf(r, options);
    descriptors.push(descriptor);
    add(`${r.id}/types.ts`, typesFile(r));
    add(`${r.id}/resource.ts`, resourceFile(r, descriptor));
    for (const [template, target] of Object.entries(RESOURCE_TEMPLATES)) {
      const text = readFileSync(join(TEMPLATES, 'resource', template), 'utf8');
      add(`${r.id}/${typeof target === 'function' ? target(r.id) : target}`, fill(text, r));
    }
    add(
      `${r.id}/${r.id}.overrides.tsx`,
      fill(readFileSync(join(TEMPLATES, 'resource', 'overrides.tsx'), 'utf8'), r),
      false,
    );
  }
  add('messages.ts', messagesFile(model, options));
  add('index.ts', indexFile(model, descriptors));
  return files;
}
