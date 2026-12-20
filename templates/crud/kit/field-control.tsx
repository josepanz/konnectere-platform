import {
  Checkbox,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
} from '@konnectere/ui';
import type { Control } from 'react-hook-form';
import type { FieldSpec, ResolvedResource } from './descriptor';
import { useCrudT } from './i18n';
import { isEnumList, isScalarList, type FormValues } from './values';

const EMPTY = '__empty__';

interface Binding {
  value: unknown;
  onChange: (value: unknown) => void;
  onBlur: () => void;
  name: string;
}

function inputType(f: FieldSpec): string {
  if (f.format === 'email') return 'email';
  if (f.format === 'uri' || f.format === 'url') return 'url';
  if (f.format === 'date') return 'date';
  if (f.format === 'date-time') return 'datetime-local';
  if (f.format === 'password') return 'password';
  return 'text';
}

const isLongText = (f: FieldSpec) =>
  f.type === 'json' ||
  (f.type === 'array' && !isEnumList(f)) ||
  (f.type === 'string' && (f.maxLength ?? 0) > 255);

function EnumSelect({
  f,
  path,
  field,
  res,
}: {
  f: FieldSpec;
  path: string;
  field: Binding;
  res: string;
}) {
  const t = useCrudT();
  const text = typeof field.value === 'string' ? field.value : '';
  return (
    <Select
      value={text === '' ? EMPTY : text}
      onValueChange={(v) => field.onChange(v === EMPTY ? '' : v)}
    >
      <FormControl>
        <SelectTrigger onBlur={field.onBlur}>
          <SelectValue placeholder={t('crud.select')} />
        </SelectTrigger>
      </FormControl>
      <SelectContent>
        {f.required ? null : <SelectItem value={EMPTY}>{t('crud.none')}</SelectItem>}
        {(f.enum ?? []).map((v) => (
          <SelectItem key={v} value={v}>
            {t(`${res}.enums.${path}.${v}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function EnumChecks({
  f,
  path,
  field,
  res,
}: {
  f: FieldSpec;
  path: string;
  field: Binding;
  res: string;
}) {
  const t = useCrudT();
  const selected = Array.isArray(field.value) ? (field.value as string[]) : [];
  return (
    <div role="group" aria-label={t(`${res}.fields.${path}`)} className="flex flex-wrap gap-3">
      {(f.item?.enum ?? []).map((v) => (
        <label key={v} className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={selected.includes(v)}
            onCheckedChange={(checked) =>
              field.onChange(checked ? [...selected, v] : selected.filter((x) => x !== v))
            }
          />
          {t(`${res}.enums.${path}.${v}`)}
        </label>
      ))}
    </div>
  );
}

function Control({
  f,
  path,
  field,
  res,
}: {
  f: FieldSpec;
  path: string;
  field: Binding;
  res: string;
}) {
  const text = typeof field.value === 'string' ? field.value : '';
  if (f.type === 'boolean') {
    return (
      <FormControl>
        <Switch
          checked={Boolean(field.value)}
          onCheckedChange={field.onChange}
          onBlur={field.onBlur}
        />
      </FormControl>
    );
  }
  if (f.enum) return <EnumSelect f={f} path={path} field={field} res={res} />;
  if (isEnumList(f)) return <EnumChecks f={f} path={path} field={field} res={res} />;
  if (isLongText(f)) {
    return (
      <FormControl>
        <Textarea
          rows={isScalarList(f) ? 4 : 6}
          className={f.type === 'json' || f.type === 'array' ? 'font-mono text-xs' : undefined}
          value={text}
          onChange={field.onChange}
          onBlur={field.onBlur}
          name={field.name}
        />
      </FormControl>
    );
  }
  const numeric = f.type === 'integer' || f.type === 'number';
  return (
    <FormControl>
      <Input
        type={inputType(f)}
        inputMode={numeric ? 'decimal' : undefined}
        value={text}
        onChange={field.onChange}
        onBlur={field.onBlur}
        name={field.name}
      />
    </FormControl>
  );
}

interface FieldsProps<T> {
  resource: ResolvedResource<T>;
  fields: readonly FieldSpec[];
  control: Control<FormValues>;
  prefix?: string;
}

/** Campos del formulario derivados del schema (los anidados van en un `fieldset`). */
export function FormFields<T>({ resource, fields, control, prefix = '' }: FieldsProps<T>) {
  const t = useCrudT();
  const res = resource.id;
  return fields.map((f) => {
    const path = `${prefix}${f.name}`;
    if (f.type === 'object') {
      return (
        <fieldset key={path} className="flex flex-col gap-4 rounded-md border border-border p-4">
          <legend className="px-1 text-sm font-medium">{t(`${res}.fields.${path}`)}</legend>
          <FormFields
            resource={resource}
            fields={f.fields ?? []}
            control={control}
            prefix={`${path}.`}
          />
        </fieldset>
      );
    }
    const Custom = prefix === '' ? resource.overrides.fields?.[f.name] : undefined;
    return (
      <FormField
        key={path}
        control={control}
        name={path}
        render={({ field }) => (
          <FormItem>
            <FormLabel>
              {t(`${res}.fields.${path}`)}
              {f.required ? ' *' : ''}
            </FormLabel>
            {Custom ? (
              <Custom label={t(`${res}.fields.${path}`)} {...field} />
            ) : (
              <Control f={f} path={path} field={field} res={res} />
            )}
            {f.help ? <FormDescription>{t(`${res}.help.${path}`)}</FormDescription> : null}
            {isScalarList(f) ? <FormDescription>{t('crud.onePerLine')}</FormDescription> : null}
            <FormMessage />
          </FormItem>
        )}
      />
    );
  });
}
