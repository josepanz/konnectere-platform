import { readFileSync } from 'node:fs';
import {
  createPermissionMapper,
  parsePermissionMapConfig,
  type PermissionMapper,
} from '@josepanz/konnectere-contracts';

/**
 * Construye el `PermissionMapper` desde `PERMISSIONS_MAP`: un JSON (`{"format":"colon","module":"admin"}`) o la ruta de un
 * archivo JSON. Sin la variable devuelve `undefined` (comportamiento actual: los permisos ya vienen en formato nativo).
 * Lo usa auth-bff al construir los permisos de la sesión: `mapper.map(claims, roles)`.
 */
export function permissionMapperFromEnv(
  env: Record<string, string | undefined> = process.env,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): PermissionMapper | undefined {
  const raw = env.PERMISSIONS_MAP?.trim();
  if (!raw) return undefined;
  let text = raw;
  if (!raw.startsWith('{')) {
    try {
      text = read(raw);
    } catch (error) {
      throw new Error(`PERMISSIONS_MAP: no se pudo leer '${raw}'`, { cause: error });
    }
  }
  try {
    return createPermissionMapper(parsePermissionMapConfig(text));
  } catch (error) {
    throw new Error(
      `PERMISSIONS_MAP inválido: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}
