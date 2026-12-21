import { isPermission, PLATFORM_ADMIN, type Permission } from './permissions.js';

/**
 * Formatos de permisos que puede entregar un IdP o un sistema existente:
 * - `native`: `<modulo>:<recurso>.<accion>` (el formato del ecosistema; se conserva).
 * - `colon`: `<recurso>:<accion>` (ej. `audit:read`) -> `<modulo>:<recurso>.<accion>`.
 * - `dot`: `<recurso>.<accion>` (ej. `audit.read`; con más de dos segmentos, el último es la acción).
 * - `scope`: scope OAuth `<recurso>.<accion>` o `<recurso>:<accion>`.
 * Los tres últimos necesitan `module` (el prefijo de módulo que se antepone).
 */
export type PermissionFormat = 'native' | 'colon' | 'dot' | 'scope';
export const PERMISSION_FORMATS: readonly PermissionFormat[] = ['native', 'colon', 'dot', 'scope'];

/** Regla de traducción: `from` es el texto exacto o una regex (`/^a:(.*)$/i`, en JSON); `to` admite `$1`. */
export interface PermissionRule {
  from: string | RegExp;
  to: string | readonly string[];
}

export interface PermissionMapConfig {
  /** Formato de los permisos entrantes que no coinciden con ninguna regla; por defecto `native`. */
  format?: PermissionFormat;
  /** Prefijo de módulo para los formatos `colon`/`dot`/`scope`. */
  module?: string;
  /** Reglas explícitas; gana la primera que coincide. */
  rules?: readonly PermissionRule[];
  /** Rol -> permisos (se suman a los entrantes). */
  roles?: Readonly<Record<string, readonly string[]>>;
}

export interface PermissionMapResult {
  permissions: Permission[];
  /** Entradas que no se pudieron traducir a un permiso válido (para diagnóstico; nunca se otorgan). */
  unmapped: string[];
}

export interface PermissionMapper {
  map(raw: readonly string[], roles?: readonly string[]): Permission[];
  mapWithReport(raw: readonly string[], roles?: readonly string[]): PermissionMapResult;
}

const SEGMENT = /^[a-z][a-z0-9-]*$/;

function fromFormat(
  raw: string,
  format: PermissionFormat,
  module: string | undefined,
): string | undefined {
  if (format === 'native') return raw;
  if (!module) return undefined;
  const value = raw.toLowerCase();
  let resource: string;
  let action: string;
  if (format === 'colon') {
    const parts = value.split(':');
    if (parts.length !== 2) return undefined;
    [resource, action] = parts as [string, string];
  } else {
    const separator = format === 'scope' && value.includes(':') ? ':' : '.';
    const parts = value.split(separator);
    if (parts.length < 2) return undefined;
    action = parts[parts.length - 1] as string;
    resource = parts.slice(0, -1).join('-');
  }
  if (!SEGMENT.test(resource) || !SEGMENT.test(action)) return undefined;
  return `${module}:${resource}.${action}`;
}

function applyRule(raw: string, rule: PermissionRule): string[] | undefined {
  const targets = typeof rule.to === 'string' ? [rule.to] : rule.to;
  if (typeof rule.from === 'string') return rule.from === raw ? [...targets] : undefined;
  const match = new RegExp(rule.from.source, rule.from.flags.replace(/[gy]/g, '')).exec(raw);
  if (!match) return undefined;
  return targets.map((to) => to.replace(/\$(\d)/g, (_m, i: string) => match[Number(i)] ?? ''));
}

/** Traductor de permisos configurable. Solo devuelve permisos con formato válido; el resto va a `unmapped`. */
export function createPermissionMapper(config: PermissionMapConfig = {}): PermissionMapper {
  const format = config.format ?? 'native';
  if (!PERMISSION_FORMATS.includes(format))
    throw new Error(`formato de permisos desconocido: ${format}`);
  if (format !== 'native' && !config.module) {
    throw new Error(`el formato '${format}' requiere \`module\` (prefijo del módulo)`);
  }
  const rules = config.rules ?? [];
  const roleMap = config.roles ?? {};

  const translate = (raw: string): string[] => {
    if (raw === PLATFORM_ADMIN) return [raw];
    for (const rule of rules) {
      const out = applyRule(raw, rule);
      if (out) return out;
    }
    const converted = fromFormat(raw, format, config.module);
    return converted === undefined ? [] : [converted];
  };

  const mapWithReport = (
    raw: readonly string[],
    roles: readonly string[] = [],
  ): PermissionMapResult => {
    const granted = new Set<Permission>();
    const unmapped: string[] = [];
    const add = (entry: string, targets: string[]): void => {
      const valid = targets.filter((t): t is Permission => isPermission(t));
      if (valid.length === 0 || valid.length !== targets.length) unmapped.push(entry);
      for (const permission of valid) granted.add(permission);
    };
    for (const entry of raw) add(entry, translate(entry));
    // Los permisos de un rol ya se declaran en formato nativo: no pasan por la conversión de formato.
    for (const entry of roles.flatMap((role) => roleMap[role] ?? [])) add(entry, [entry]);
    return { permissions: [...granted], unmapped };
  };

  return { mapWithReport, map: (raw, roles) => mapWithReport(raw, roles).permissions };
}

const REGEX_LITERAL = /^\/(.+)\/([a-z]*)$/;

function parseFrom(value: unknown, index: number): string | RegExp {
  if (typeof value !== 'string' || value === '') throw new Error(`rules[${index}].from inválido`);
  const literal = REGEX_LITERAL.exec(value);
  if (!literal) return value;
  try {
    return new RegExp(literal[1] as string, literal[2]);
  } catch {
    throw new Error(`rules[${index}].from: regex inválida`);
  }
}

function parseRule(value: unknown, index: number): PermissionRule {
  const rule = value as { from?: unknown; to?: unknown } | null;
  const to = rule?.to;
  const okTo =
    typeof to === 'string' ||
    (Array.isArray(to) && to.length > 0 && to.every((t) => typeof t === 'string'));
  if (!rule || !okTo) throw new Error(`rules[${index}].to inválido`);
  return { from: parseFrom(rule.from, index), to: to as string | string[] };
}

function parseRoles(value: unknown): Record<string, string[]> {
  const roles = value as Record<string, unknown> | null;
  if (typeof roles !== 'object' || roles === null) throw new Error('roles debe ser un objeto');
  for (const [role, perms] of Object.entries(roles)) {
    if (!Array.isArray(perms) || !perms.every((p) => typeof p === 'string')) {
      throw new Error(`roles.${role} debe ser una lista de permisos`);
    }
  }
  return roles as Record<string, string[]>;
}

function parseFormat(value: unknown): PermissionFormat {
  if (!PERMISSION_FORMATS.includes(value as PermissionFormat)) {
    throw new Error(`format inválido: ${String(value)} (${PERMISSION_FORMATS.join('|')})`);
  }
  return value as PermissionFormat;
}

function parseModule(value: unknown): string {
  if (typeof value !== 'string' || !SEGMENT.test(value)) throw new Error('module inválido');
  return value;
}

/** Valida y normaliza una configuración leída de JSON (`PERMISSIONS_MAP`). Lanza `Error` con el campo inválido. */
export function parsePermissionMapConfig(input: unknown): PermissionMapConfig {
  const value = (typeof input === 'string' ? JSON.parse(input) : input) as Record<
    string,
    unknown
  > | null;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('PERMISSIONS_MAP debe ser un objeto');
  }
  if (value.rules !== undefined && !Array.isArray(value.rules))
    throw new Error('rules debe ser una lista');
  return {
    ...(value.format === undefined ? {} : { format: parseFormat(value.format) }),
    ...(value.module === undefined ? {} : { module: parseModule(value.module) }),
    ...(value.rules === undefined ? {} : { rules: (value.rules as unknown[]).map(parseRule) }),
    ...(value.roles === undefined ? {} : { roles: parseRoles(value.roles) }),
  };
}
