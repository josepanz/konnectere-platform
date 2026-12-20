import type { Permission } from '@konnectere/contracts';
import type { ComponentType, ReactNode } from 'react';

/** Tipo normalizado de un campo del OpenAPI. `json` = no representable como control simple (se edita como JSON). */
export type FieldType = 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array' | 'json';

export interface FieldSpec {
  name: string;
  type: FieldType;
  format?: string;
  enum?: readonly string[];
  required?: boolean;
  nullable?: boolean;
  readOnly?: boolean;
  writeOnly?: boolean;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
  /** Campos de un objeto anidado. */
  fields?: readonly FieldSpec[];
  /** Ítem de un array. */
  item?: FieldSpec;
  /** Hay texto de ayuda (`description`) en el catálogo i18n. */
  help?: boolean;
}

export type ParamType = 'uuid' | 'int' | 'slug' | { pattern: string };

export interface PaginationSpec {
  /** `page` (número de página), `offset`, `cursor` o `none` (el upstream devuelve todo: se pagina en el navegador). */
  style: 'page' | 'offset' | 'cursor' | 'none';
  pageParam?: string;
  offsetParam?: string;
  cursorParam?: string;
  sizeParam?: string;
  /** Primera página (`page`): 0 o 1. */
  base?: number;
  pageSize: number;
}

export interface SortSpec {
  param: string;
  dirParam?: string;
  /** `prefix` (`-campo`), `comma` (`campo,desc`) o `pair` (`sort=campo&dir=desc`). */
  style: 'prefix' | 'comma' | 'pair';
  /** Campos ordenables (vacío = cualquier columna). */
  fields: readonly string[];
}

export interface ListSpec {
  pagination: PaginationSpec;
  sort?: SortSpec;
  searchParam?: string;
  filters: readonly FieldSpec[];
  /** Propiedad con los ítems en la respuesta (`null` = la respuesta es el array). */
  itemsKey: string | null;
  totalKey?: string;
  cursorKey?: string;
}

export interface ResourcePermissions {
  read: Permission;
  create?: Permission;
  update?: Permission;
  delete?: Permission;
}

/** Descripción de un recurso CRUD generada desde el OpenAPI (la consumen las pantallas, el cliente y los mocks). */
export interface ResourceDescriptor {
  /** Id del recurso (kebab): clave de i18n, de permisos y de rutas. */
  id: string;
  module: string;
  /** Path en el BFF (relativo a `/api/<module>/v1`). */
  apiPath: string;
  /** Path absoluto de la pantalla de listado en el shell. */
  routePath: string;
  idField: string;
  idType: ParamType;
  /** Campo con el que se nombra un registro (títulos, confirmaciones). */
  titleField: string;
  permissions: ResourcePermissions;
  operations: {
    list: boolean;
    get: boolean;
    create: boolean;
    update: 'PUT' | 'PATCH' | false;
    delete: boolean;
  };
  list: ListSpec;
  entity: readonly FieldSpec[];
  columns: readonly string[];
  createFields: readonly FieldSpec[];
  updateFields: readonly FieldSpec[];
}

/** Props de un control de formulario propio (`overrides.fields`). */
export interface CustomFieldProps {
  name: string;
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  onBlur: () => void;
}

/**
 * Personalización de un recurso (`<recurso>.overrides.tsx`, nunca lo pisa el generador): columnas, textos, campos
 * ocultos y componentes propios. Lo que no se declara usa lo generado.
 */
export interface ResourceOverrides<T> {
  /** Columnas del listado, en orden (nombres de campo). */
  columns?: readonly string[];
  /** Campos que no se muestran en el formulario ni en el detalle. */
  hiddenFields?: readonly string[];
  /** Textos por idioma (`{ es: { 'orders.fields.note': 'Observación' } }`); pisan el catálogo generado. */
  messages?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Celda propia por columna. */
  cells?: Readonly<Record<string, (row: T) => ReactNode>>;
  /** Control propio por campo del formulario. */
  fields?: Readonly<Record<string, ComponentType<CustomFieldProps>>>;
  /** Contenido extra al pie del detalle. */
  detailFooter?: ComponentType<{ record: T }>;
}

export type Row = Record<string, unknown>;

/** Descriptor con sus overrides ya aplicados (lo que reciben las pantallas). */
export interface ResolvedResource<T = Row> extends ResourceDescriptor {
  overrides: ResourceOverrides<T>;
}

/** Aplica los overrides al descriptor generado. */
export function withOverrides<T>(
  descriptor: ResourceDescriptor,
  overrides: ResourceOverrides<T>,
): ResolvedResource<T> {
  const hidden = new Set(overrides.hiddenFields ?? []);
  const visible = (fields: readonly FieldSpec[]) => fields.filter((f) => !hidden.has(f.name));
  return {
    ...descriptor,
    columns: overrides.columns ?? descriptor.columns,
    entity: visible(descriptor.entity),
    createFields: visible(descriptor.createFields),
    updateFields: visible(descriptor.updateFields),
    overrides,
  };
}
