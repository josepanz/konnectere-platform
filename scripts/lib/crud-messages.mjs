// Catálogo i18n de las pantallas generadas por `knx:crud`: textos comunes por idioma + claves por recurso derivadas del
// OpenAPI (`title`/`description` del schema o el nombre humanizado). Los textos del OpenAPI no se traducen: se repiten en
// cada idioma y se ajustan en `<recurso>.overrides.tsx` (`messages`).
import { humanize } from './crud-openapi.mjs';

export const SUPPORTED_LANGS = ['es', 'en', 'pt'];

const COMMON = {
  es: {
    new: 'Nuevo',
    edit: 'Editar',
    delete: 'Eliminar',
    save: 'Guardar',
    cancel: 'Cancelar',
    retry: 'Reintentar',
    search: 'Buscar…',
    select: 'Seleccionar',
    all: 'todos',
    none: 'Ninguno',
    yes: 'Sí',
    no: 'No',
    actions: 'Acciones',
    loadError: 'No se pudieron cargar los datos.',
    notFound: 'El registro no existe.',
    forbidden: 'No tenés permiso para esta acción.',
    unexpectedError: 'Ocurrió un error inesperado. Probá de nuevo.',
    confirmDeleteTitle: '¿Eliminar el registro?',
    confirmDelete: 'Se eliminará «{name}». Esta acción no se puede deshacer.',
    emptyTitle: 'No hay registros',
    emptyDescription: 'Todavía no hay datos o ninguno coincide con la búsqueda.',
    onePerLine: 'Un valor por línea.',
    'validation.required': 'Este campo es obligatorio.',
    'validation.email': 'Ingresá un email válido.',
    'validation.url': 'Ingresá una URL válida (http/https).',
    'validation.uuid': 'Ingresá un identificador UUID válido.',
    'validation.date': 'Ingresá una fecha válida.',
    'validation.pattern': 'El formato no es válido.',
    'validation.number': 'Ingresá un número.',
    'validation.integer': 'Ingresá un número entero.',
    'validation.min': 'Debe ser mayor o igual a {min}.',
    'validation.max': 'Debe ser menor o igual a {max}.',
    'validation.minLength': 'Debe tener al menos {min} caracteres.',
    'validation.maxLength': 'Debe tener como máximo {max} caracteres.',
    'validation.json': 'El JSON no es válido.',
  },
  en: {
    new: 'New',
    edit: 'Edit',
    delete: 'Delete',
    save: 'Save',
    cancel: 'Cancel',
    retry: 'Retry',
    search: 'Search…',
    select: 'Select',
    all: 'all',
    none: 'None',
    yes: 'Yes',
    no: 'No',
    actions: 'Actions',
    loadError: 'Could not load the data.',
    notFound: 'The record does not exist.',
    forbidden: 'You are not allowed to perform this action.',
    unexpectedError: 'Something went wrong. Please try again.',
    confirmDeleteTitle: 'Delete the record?',
    confirmDelete: '“{name}” will be deleted. This cannot be undone.',
    emptyTitle: 'No records',
    emptyDescription: 'There is no data yet or nothing matches the search.',
    onePerLine: 'One value per line.',
    'validation.required': 'This field is required.',
    'validation.email': 'Enter a valid email.',
    'validation.url': 'Enter a valid URL (http/https).',
    'validation.uuid': 'Enter a valid UUID.',
    'validation.date': 'Enter a valid date.',
    'validation.pattern': 'The format is not valid.',
    'validation.number': 'Enter a number.',
    'validation.integer': 'Enter a whole number.',
    'validation.min': 'Must be greater than or equal to {min}.',
    'validation.max': 'Must be less than or equal to {max}.',
    'validation.minLength': 'Must be at least {min} characters.',
    'validation.maxLength': 'Must be at most {max} characters.',
    'validation.json': 'The JSON is not valid.',
  },
  pt: {
    new: 'Novo',
    edit: 'Editar',
    delete: 'Excluir',
    save: 'Salvar',
    cancel: 'Cancelar',
    retry: 'Tentar novamente',
    search: 'Buscar…',
    select: 'Selecionar',
    all: 'todos',
    none: 'Nenhum',
    yes: 'Sim',
    no: 'Não',
    actions: 'Ações',
    loadError: 'Não foi possível carregar os dados.',
    notFound: 'O registro não existe.',
    forbidden: 'Você não tem permissão para esta ação.',
    unexpectedError: 'Ocorreu um erro inesperado. Tente novamente.',
    confirmDeleteTitle: 'Excluir o registro?',
    confirmDelete: '“{name}” será excluído. Esta ação não pode ser desfeita.',
    emptyTitle: 'Nenhum registro',
    emptyDescription: 'Ainda não há dados ou nada corresponde à busca.',
    onePerLine: 'Um valor por linha.',
    'validation.required': 'Este campo é obrigatório.',
    'validation.email': 'Informe um e-mail válido.',
    'validation.url': 'Informe uma URL válida (http/https).',
    'validation.uuid': 'Informe um UUID válido.',
    'validation.date': 'Informe uma data válida.',
    'validation.pattern': 'O formato não é válido.',
    'validation.number': 'Informe um número.',
    'validation.integer': 'Informe um número inteiro.',
    'validation.min': 'Deve ser maior ou igual a {min}.',
    'validation.max': 'Deve ser menor ou igual a {max}.',
    'validation.minLength': 'Deve ter pelo menos {min} caracteres.',
    'validation.maxLength': 'Deve ter no máximo {max} caracteres.',
    'validation.json': 'O JSON não é válido.',
  },
};

const VERBS = {
  es: { new: 'Crear', edit: 'Editar' },
  en: { new: 'New', edit: 'Edit' },
  pt: { new: 'Criar', edit: 'Editar' },
};

/** Claves de campos (anidados con punto), ayudas y valores de enum. */
function fieldKeys(id, fields, prefix, out) {
  for (const f of fields) {
    const path = `${prefix}${f.name}`;
    out[`${id}.fields.${path}`] = f.label;
    if (f.description) out[`${id}.help.${path}`] = f.description;
    for (const v of f.enum ?? f.item?.enum ?? []) out[`${id}.enums.${path}.${v}`] = humanize(v);
    if (f.type === 'object') fieldKeys(id, f.fields ?? [], `${path}.`, out);
  }
}

function resourceKeys(resource, lang) {
  const { id, label } = resource;
  const lower = label.singular.toLowerCase();
  const out = {
    [`${id}.title`]: label.plural,
    [`${id}.description`]: resource.description ?? '',
    [`${id}.new`]: `${VERBS[lang].new} ${lower}`,
    [`${id}.edit`]: `${VERBS[lang].edit} ${lower}`,
    [`nav.${id}`]: label.plural,
  };
  const body = [
    ...(resource.ops.create?.body?.fields ?? []),
    ...(resource.ops.update?.body?.fields ?? []),
  ];
  const seen = new Set(resource.entity.map((f) => f.name));
  fieldKeys(
    id,
    [...resource.entity, ...body.filter((f) => !seen.has(f.name) && seen.add(f.name))],
    '',
    out,
  );
  for (const f of resource.ops.list?.filters ?? []) {
    out[`${id}.filters.${f.name}`] = f.label;
    for (const v of f.enum ?? []) out[`${id}.enums.${f.name}.${v}`] ??= humanize(v);
  }
  return out;
}

/** Catálogo `{ <lang>: { clave: texto } }` ordenado por clave (salida estable). */
export function buildMessages(resources, langs) {
  const catalog = {};
  for (const lang of langs) {
    const all = Object.fromEntries(Object.entries(COMMON[lang]).map(([k, v]) => [`crud.${k}`, v]));
    for (const r of resources) Object.assign(all, resourceKeys(r, lang));
    catalog[lang] = Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)));
  }
  return catalog;
}
