// knx:generated — no editar: se regenera con `pnpm knx:crud` (personalizar en *.overrides.tsx)
// Marcador vacío hasta la primera corrida de `pnpm knx:crud --out <este repo>`, que reemplaza este archivo.
import type { ModuleContext, NavItem, Permission } from '@konnectere/contracts';
import type { RouteObject } from 'react-router';

/** Rutas privadas (relativas al basePath) de las pantallas generadas: sumarlas a `routes.private` del manifest. */
export const generatedRoutes: RouteObject[] = [];

/** Permisos que usan las pantallas generadas (para `permissions` del manifest). */
export const GENERATED_PERMISSIONS: readonly Permission[] = [];

/** Entradas de navegación (una por recurso con listado), en el idioma actual. */
export function generatedNavigation(_locale?: string): NavItem[] {
  return [];
}

/** Llamar desde `init(ctx)` del manifest: cliente HTTP e idioma del shell. */
export function initGenerated(_ctx: ModuleContext): void {}
