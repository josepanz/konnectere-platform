// Catálogo base de códigos de auditoría con textos es/en. Los textos se generan en el servidor a
// partir del código y el detalle: nunca texto libre de una persona. Cada servicio puede ampliar el
// catálogo con `defineAuditCodes`.
import {
  AUDIT_CODE_PATTERN,
  type AuditCode,
  type AuditDetail,
  type AuditLocale,
  DEFAULT_AUDIT_LOCALE,
} from './audit.js';

export interface AuditCodeSpec {
  name: Readonly<Record<AuditLocale, string>>;
  /** Plantilla con `{{clave}}` del detalle; una clave ausente se rinde vacía. */
  description: Readonly<Record<AuditLocale, string>>;
}

const T = (es: string, en: string, esDesc: string, enDesc: string): AuditCodeSpec => ({
  name: { es, en },
  description: { es: esDesc, en: enDesc },
});

/** Valida y devuelve un catálogo propio; falla ante un código mal formado. */
export function defineAuditCodes<K extends string>(
  codes: Readonly<Record<K, AuditCodeSpec>>,
): Readonly<Record<K, AuditCodeSpec>> {
  for (const code of Object.keys(codes)) {
    if (!AUDIT_CODE_PATTERN.test(code)) throw new Error(`Código de auditoría inválido: ${code}`);
  }
  return codes;
}

export const AUDIT_CODES = defineAuditCodes({
  LOGIN_SUCCEEDED: T(
    'Inicio de sesión',
    'Sign-in',
    'Inicio de sesión correcto.',
    'Successful sign-in.',
  ),
  LOGIN_FAILED: T(
    'Inicio de sesión fallido',
    'Failed sign-in',
    'Credenciales incorrectas o cuenta no disponible ({{reason}}).',
    'Wrong credentials or unavailable account ({{reason}}).',
  ),
  LOGIN_LOCKED: T(
    'Cuenta bloqueada',
    'Account locked',
    'La cuenta se bloqueó por demasiados intentos fallidos.',
    'The account was locked after too many failed attempts.',
  ),
  LOGOUT: T('Cierre de sesión', 'Sign-out', 'La persona cerró su sesión.', 'The user signed out.'),
  SESSION_EXPIRED: T(
    'Sesión expirada',
    'Session expired',
    'La sesión expiró.',
    'The session expired.',
  ),
  SESSION_REVOKED: T(
    'Sesión revocada',
    'Session revoked',
    'La sesión fue revocada.',
    'The session was revoked.',
  ),
  NEW_DEVICE: T(
    'Nuevo dispositivo',
    'New device',
    'Inicio de sesión desde un dispositivo no visto antes.',
    'Sign-in from a previously unseen device.',
  ),
  PASSWORD_RESET_REQUESTED: T(
    'Restablecimiento solicitado',
    'Password reset requested',
    'Se solicitó restablecer la contraseña.',
    'A password reset was requested.',
  ),
  PASSWORD_RESET_COMPLETED: T(
    'Restablecimiento completado',
    'Password reset completed',
    'La contraseña se restableció.',
    'The password was reset.',
  ),
  PASSWORD_CHANGED: T(
    'Contraseña cambiada',
    'Password changed',
    'La persona cambió su contraseña.',
    'The user changed their password.',
  ),
  IDENTITY_LINKED: T(
    'Identidad vinculada',
    'Identity linked',
    'Se vinculó una identidad externa ({{provider}}).',
    'An external identity was linked ({{provider}}).',
  ),
  IDENTITY_UNLINKED: T(
    'Identidad desvinculada',
    'Identity unlinked',
    'Se desvinculó una identidad externa ({{provider}}).',
    'An external identity was unlinked ({{provider}}).',
  ),
  PERMISSION_DENIED: T(
    'Permiso denegado',
    'Permission denied',
    'Acceso denegado a {{resource}}: faltan permisos ({{required}}).',
    'Access to {{resource}} was denied: missing permissions ({{required}}).',
  ),
  CSRF_REJECTED: T(
    'Solicitud rechazada por CSRF',
    'Request rejected by CSRF',
    'Se rechazó {{resource}} por origen o token CSRF ({{reason}}).',
    '{{resource}} was rejected by origin or CSRF token ({{reason}}).',
  ),
  PROXY_REQUEST_DENIED: T(
    'Solicitud al proxy rechazada',
    'Proxy request denied',
    'El proxy rechazó {{resource}} ({{reason}}).',
    'The proxy rejected {{resource}} ({{reason}}).',
  ),
  PROXY_MUTATION: T(
    'Mutación vía proxy',
    'Proxy mutation',
    '{{resource}} respondió {{status}} en {{durationMs}} ms.',
    '{{resource}} answered {{status}} in {{durationMs}} ms.',
  ),
  PROXY_UPSTREAM_ERROR: T(
    'Error del sistema upstream',
    'Upstream error',
    'El upstream falló en {{resource}} ({{reason}}).',
    'The upstream failed on {{resource}} ({{reason}}).',
  ),
  M2M_ACTOR_REJECTED: T(
    'Aserción de actor rechazada',
    'Actor assertion rejected',
    'El core rechazó la aserción del actor en {{resource}} ({{reason}}).',
    'The core rejected the actor assertion on {{resource}} ({{reason}}).',
  ),
  ROLE_ASSIGNED: T(
    'Rol asignado',
    'Role assigned',
    'Se asignó el rol {{role}}.',
    'Role {{role}} was assigned.',
  ),
  ROLE_REVOKED: T(
    'Rol revocado',
    'Role revoked',
    'Se revocó el rol {{role}}.',
    'Role {{role}} was revoked.',
  ),
  AUDIT_VERIFIED: T(
    'Integridad verificada',
    'Integrity verified',
    'Se verificó la integridad de la auditoría ({{source}}).',
    'Audit integrity was verified ({{source}}).',
  ),
  AUDIT_PURGED: T(
    'Auditoría depurada',
    'Audit purged',
    'Se depuraron registros de auditoría por retención.',
    'Audit records were purged by retention.',
  ),
});

export type BaseAuditCode = keyof typeof AUDIT_CODES;

export function isAuditCode(value: unknown): value is AuditCode {
  return typeof value === 'string' && AUDIT_CODE_PATTERN.test(value);
}

export interface ResolvedAuditCode {
  code: AuditCode;
  name: string;
  description: string;
}

/**
 * Nombre y descripción localizados. Un código desconocido (de otro servicio o más nuevo) devuelve
 * el propio código como nombre y descripción vacía, nunca falla.
 */
export function resolveAuditCode(
  code: AuditCode,
  locale: AuditLocale = DEFAULT_AUDIT_LOCALE,
  detail: AuditDetail = {},
  catalog: Readonly<Record<string, AuditCodeSpec>> = AUDIT_CODES,
): ResolvedAuditCode {
  const spec = Object.hasOwn(catalog, code) ? catalog[code] : undefined;
  if (!spec) return { code, name: code, description: '' };
  const description = spec.description[locale].replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    const value = detail[key];
    return value === undefined || value === null ? '' : String(value);
  });
  return { code, name: spec.name[locale], description };
}
