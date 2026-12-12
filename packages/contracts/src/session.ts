import type { Permission, PermissionMode } from './permissions.js';

/** Método con el que se autenticó la sesión. */
export type AuthMethod = 'oidc' | 'local';

/** Sesión visible para el front (nunca incluye tokens). */
export interface Session {
  userId: string;
  /** Id de la instancia de proveedor que autenticó (ej. `keycloak`, `google`, `local`); sin nada específico de un IdP. */
  provider: string;
  authMethod: AuthMethod;
  username: string;
  email?: string;
  displayName?: string;
  avatarUrl?: string;
  roles: string[];
  permissions: Permission[];
  /** Epoch en milisegundos en que expira la sesión. */
  expiresAt: number;
}

export interface SessionReader {
  /** Sesión actual o `null` si no hay sesión. */
  current(): Session | null;
  /** Atajo sobre `hasPermission` con la sesión actual. */
  can(required: Permission | readonly Permission[], mode?: PermissionMode): boolean;
  /** Notifica cambios (login, logout, expiración). Devuelve la función para desuscribirse. */
  subscribe(listener: (session: Session | null) => void): () => void;
}
