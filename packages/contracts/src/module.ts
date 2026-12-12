import type { RouteObject } from 'react-router';
import { z } from 'zod';
import type { EventBus } from './events.js';
import type { HttpClient } from './http.js';
import { isPermission, type Permission } from './permissions.js';
import type { SessionReader } from './session.js';

export interface NavItem {
  id: string;
  label: string;
  path: string;
  /** Clave del registro de iconos de konnectere-ui. */
  icon?: string;
  permission?: Permission | Permission[];
  children?: NavItem[];
  order?: number;
}

export interface ModuleContext {
  http: HttpClient;
  env: Readonly<Record<string, string>>;
  events: EventBus;
  session: SessionReader;
  i18n?: { locale: string };
}

export interface KonnectereModule {
  id: string;
  displayName: string;
  version: string;
  /** Prefijo de rutas del módulo en el shell (ej. `/crm`). */
  basePath: string;
  navigation: NavItem[];
  routes: { public?: RouteObject[]; private: RouteObject[] };
  permissions?: readonly Permission[];
  init?(ctx: ModuleContext): void | Promise<void>;
}

const permissionSchema = z.custom<Permission>(
  isPermission,
  'permiso inválido (formato modulo:recurso.accion)',
);

const navItemSchema: z.ZodType<NavItem> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    path: z.string().startsWith('/'),
    icon: z.string().optional(),
    permission: z.union([permissionSchema, z.array(permissionSchema)]).optional(),
    children: z.array(navItemSchema).optional(),
    order: z.number().optional(),
  }),
);

export const moduleSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'id en kebab-case minúsculas'),
  displayName: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+/, 'versión semver'),
  basePath: z.string().regex(/^\/[a-z0-9/-]*$/, 'basePath debe comenzar con /'),
  navigation: z.array(navItemSchema),
  routes: z.object({
    public: z.array(z.custom<RouteObject>()).optional(),
    private: z.array(z.custom<RouteObject>()),
  }),
  permissions: z.array(permissionSchema).optional(),
  init: z
    .custom<NonNullable<KonnectereModule['init']>>((value) => typeof value === 'function')
    .optional(),
});

function isProduction(): boolean {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.NODE_ENV === 'production';
}

/**
 * Helper identidad para declarar el manifest de un MFE con tipado completo.
 * Valida la forma con zod fuera de producción para fallar rápido en dev/test.
 */
export function defineModule(module: KonnectereModule): KonnectereModule {
  if (!isProduction()) moduleSchema.parse(module);
  return module;
}
