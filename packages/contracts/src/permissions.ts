/** Superpermiso: concede cualquier permiso. */
export const PLATFORM_ADMIN = 'platform:admin' as const;

/** Permiso con formato `<modulo>:<recurso>.<accion>` (ej. `crm:contacts.read`) o el superpermiso. */
export type Permission = `${string}:${string}.${string}` | typeof PLATFORM_ADMIN;

export type PermissionMode = 'any' | 'all';

const PERMISSION_PATTERN = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

/** Verifica el formato de un permiso en runtime. */
export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (value === PLATFORM_ADMIN || PERMISSION_PATTERN.test(value));
}

/**
 * Evalúa si los permisos otorgados cubren los requeridos.
 * - `platform:admin` concede todo.
 * - Sin requeridos => true.
 * - `mode` 'any' (por defecto): basta uno. 'all': deben estar todos.
 */
export function hasPermission(
  granted: readonly Permission[],
  required: Permission | readonly Permission[] | undefined,
  mode: PermissionMode = 'any',
): boolean {
  if (required === undefined) return true;
  const list = typeof required === 'string' ? [required] : required;
  if (list.length === 0) return true;
  if (granted.includes(PLATFORM_ADMIN)) return true;
  return mode === 'all'
    ? list.every((permission) => granted.includes(permission))
    : list.some((permission) => granted.includes(permission));
}
