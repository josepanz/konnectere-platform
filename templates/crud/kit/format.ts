import type { TFunction } from '@konnectere/ui';
import type { FieldSpec } from './descriptor';

export interface FormatContext {
  /** Id del recurso (prefijo de las claves de enums). */
  resource: string;
  t: TFunction;
  locale: string;
}

const SIMPLE = new Set(['string', 'integer', 'number', 'boolean']);

function formatList(field: FieldSpec, value: unknown[], ctx: FormatContext): string | undefined {
  const item = field.item;
  if (item?.enum)
    return value.map((v) => ctx.t(`${ctx.resource}.enums.${field.name}.${String(v)}`)).join(', ');
  return item && SIMPLE.has(item.type) ? value.join(', ') : undefined;
}

function formatDateTime(value: unknown, locale: string): string | undefined {
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return undefined;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

/** Texto de un valor para tablas y detalle (fechas y números con el locale, enums y booleanos traducidos). */
export function formatValue(field: FieldSpec, value: unknown, ctx: FormatContext): string {
  if (value === undefined || value === null || value === '') return '—';
  if (field.type === 'boolean') return ctx.t(value ? 'crud.yes' : 'crud.no');
  if (field.enum) return ctx.t(`${ctx.resource}.enums.${field.name}.${String(value)}`);
  const text =
    (Array.isArray(value) ? formatList(field, value, ctx) : undefined) ??
    (field.format === 'date-time' ? formatDateTime(value, ctx.locale) : undefined);
  if (text !== undefined) return text;
  if (typeof value === 'number') return new Intl.NumberFormat(ctx.locale).format(value);
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
