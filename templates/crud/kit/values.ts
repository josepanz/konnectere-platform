import type { TFunction } from '@konnectere/ui';
import { z } from 'zod';
import type { FieldSpec, Row } from './descriptor';

/** Valores del formulario: texto en los campos simples, booleanos, listas de opciones y objetos anidados. */
export type FormValues = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?\d+(\.\d+)?$/;
const INTEGER = /^-?\d+$/;

const REQUIRED = 'crud.validation.required';
const pad = (n: number) => String(n).padStart(2, '0');

/** ISO → valor de `<input type="datetime-local">` (hora local). */
export function toLocalDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const isEnumList = (f: FieldSpec) => f.type === 'array' && Boolean(f.item?.enum);
export const isScalarList = (f: FieldSpec) =>
  f.type === 'array' &&
  !f.item?.enum &&
  ['string', 'integer', 'number', 'boolean'].includes(f.item?.type ?? '');

function textOf(field: FieldSpec, value: unknown): string {
  if (value === undefined || value === null) return '';
  if (field.type === 'json' || (field.type === 'array' && !isScalarList(field)))
    return JSON.stringify(value, null, 2);
  if (isScalarList(field)) return Array.isArray(value) ? value.map(String).join('\n') : '';
  if (field.format === 'date-time') return toLocalDateTime(String(value));
  if (field.format === 'date') return String(value).slice(0, 10);
  return String(value);
}

/** Valores iniciales del formulario (alta: defaults del schema; edición: el registro). */
export function formDefaults(fields: readonly FieldSpec[], record?: Row): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    const value = record ? record[f.name] : f.default;
    if (f.type === 'boolean') out[f.name] = value === undefined ? false : Boolean(value);
    else if (isEnumList(f)) out[f.name] = Array.isArray(value) ? value.map(String) : [];
    else if (f.type === 'object')
      out[f.name] = formDefaults(f.fields ?? [], (value ?? undefined) as Row | undefined);
    else out[f.name] = textOf(f, value);
  }
  return out;
}

function parseText(field: FieldSpec, text: string): unknown {
  if (field.type === 'integer' || field.type === 'number') return Number(text);
  if (field.type === 'json' || field.type === 'array') {
    if (isScalarList(field)) {
      const items = text
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      return field.item?.type === 'string' ? items : items.map(Number);
    }
    return JSON.parse(text) as unknown;
  }
  if (field.format === 'date-time') return new Date(text).toISOString();
  return text;
}

/** Valores del formulario → cuerpo JSON. Vacío: `null` si el campo es nullable y se edita; si no, se omite. */
export function toBody(fields: readonly FieldSpec[], values: FormValues, editing: boolean): Row {
  const out: Row = {};
  for (const f of fields) {
    const value = values[f.name];
    if (f.type === 'boolean' || isEnumList(f)) out[f.name] = value;
    else if (f.type === 'object') {
      const nested = toBody(f.fields ?? [], (value ?? {}) as FormValues, editing);
      if (!isBlank(value) || f.required) out[f.name] = nested;
      else if (editing && f.nullable) out[f.name] = null;
    } else if (typeof value === 'string' && value.trim() !== '') out[f.name] = parseText(f, value);
    else if (editing && f.nullable) out[f.name] = null;
  }
  return out;
}

/** Email simple (sin regex con backtracking): `algo@dominio.tld` sin espacios. */
function isEmail(v: string): boolean {
  const at = v.indexOf('@');
  const dot = v.lastIndexOf('.');
  return at > 0 && at === v.lastIndexOf('@') && dot > at + 1 && dot < v.length - 1 && !/\s/.test(v);
}

function checkFormat(f: FieldSpec, v: string, t: TFunction): string | undefined {
  if (f.format === 'email' && !isEmail(v)) return t('crud.validation.email');
  if ((f.format === 'uri' || f.format === 'url') && !/^https?:\/\/\S+$/.test(v))
    return t('crud.validation.url');
  if (f.format === 'uuid' && !UUID.test(v)) return t('crud.validation.uuid');
  if (f.format === 'date' && !DATE.test(v)) return t('crud.validation.date');
  if (f.pattern && !new RegExp(f.pattern, 'u').test(v)) return t('crud.validation.pattern');
  return undefined;
}

function checkNumber(f: FieldSpec, v: string, t: TFunction): string | undefined {
  if (!(f.type === 'integer' ? INTEGER : NUMBER).test(v))
    return t(f.type === 'integer' ? 'crud.validation.integer' : 'crud.validation.number');
  const n = Number(v);
  if (f.minimum !== undefined && n < f.minimum) return t('crud.validation.min', { min: f.minimum });
  if (f.maximum !== undefined && n > f.maximum) return t('crud.validation.max', { max: f.maximum });
  return undefined;
}

function checkJson(v: string, t: TFunction): string | undefined {
  try {
    JSON.parse(v);
    return undefined;
  } catch {
    return t('crud.validation.json');
  }
}

/** Valida un campo de texto según su schema; `undefined` = válido. */
export function checkText(f: FieldSpec, v: string, t: TFunction): string | undefined {
  if (v.trim() === '') return f.required ? t(REQUIRED) : undefined;
  if (f.type === 'integer' || f.type === 'number') return checkNumber(f, v, t);
  if (f.type === 'json' || (f.type === 'array' && !isScalarList(f))) return checkJson(v, t);
  if (isScalarList(f)) return undefined;
  if (f.minLength !== undefined && v.length < f.minLength)
    return t('crud.validation.minLength', { min: f.minLength });
  if (f.maxLength !== undefined && v.length > f.maxLength)
    return t('crud.validation.maxLength', { max: f.maxLength });
  if (f.enum && !f.enum.includes(v)) return t(REQUIRED);
  return checkFormat(f, v, t);
}

/** ¿El objeto anidado quedó sin completar? (un objeto opcional vacío no exige sus campos requeridos). */
function isBlank(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && Object.values(value).every(isBlank);
}

function objectSchema(f: FieldSpec, t: TFunction): z.ZodType {
  const inner = buildFormSchema(f.fields ?? [], t);
  if (f.required) return inner;
  return z.looseObject({}).superRefine((value, ctx) => {
    if (isBlank(value)) return;
    const result = inner.safeParse(value);
    if (result.success) return;
    for (const issue of result.error.issues)
      ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path });
  });
}

function fieldSchema(f: FieldSpec, t: TFunction): z.ZodType {
  if (f.type === 'boolean') return z.boolean();
  if (f.type === 'object') return objectSchema(f, t);
  if (isEnumList(f)) {
    return z.array(z.string()).refine((v) => !f.required || v.length > 0, t(REQUIRED));
  }
  return z.string().superRefine((v, ctx) => {
    const message = checkText(f, v, t);
    if (message) ctx.addIssue({ code: 'custom', message });
  });
}

/** Schema zod del formulario derivado del OpenAPI (requeridos, formatos, longitudes, rangos, patrones, enums). */
export function buildFormSchema(fields: readonly FieldSpec[], t: TFunction): z.ZodObject {
  return z.object(Object.fromEntries(fields.map((f) => [f.name, fieldSchema(f, t)])));
}
