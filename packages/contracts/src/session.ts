import type { Permission, PermissionMode } from './permissions.js';

/** Sesión visible para el front (nunca incluye tokens). */
export interface Session {
  userId: string;
  username: string;
  email?: string;
  displayName?: string;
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
