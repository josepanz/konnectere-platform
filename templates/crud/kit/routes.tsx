import { RequireAuth, RequirePermission } from '@konnectere/auth-web';
import type { Permission } from '@konnectere/contracts';
import { Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import type { RouteObject } from 'react-router';
import type { ResourceDescriptor } from './descriptor';
import { Loading } from './states';

type Page = LazyExoticComponent<ComponentType>;

const guarded = (permission: Permission, Page: Page) => (
  <RequireAuth>
    <RequirePermission permission={permission}>
      <Suspense fallback={<Loading />}>
        <Page />
      </Suspense>
    </RequirePermission>
  </RequireAuth>
);

/** Rutas (relativas al `basePath` del módulo) de un recurso, con carga diferida y permiso por pantalla. */
export function resourceRoutes(
  d: ResourceDescriptor,
  pages: { list: Page; detail: Page; form: Page; edit: Page },
): RouteObject[] {
  const base = d.routePath.split('/').filter(Boolean).slice(1).join('/');
  const routes: RouteObject[] = [];
  if (d.operations.list)
    routes.push({ path: base, element: guarded(d.permissions.read, pages.list) });
  if (d.operations.create && d.permissions.create)
    routes.push({ path: `${base}/new`, element: guarded(d.permissions.create, pages.form) });
  if (d.operations.get)
    routes.push({ path: `${base}/:id`, element: guarded(d.permissions.read, pages.detail) });
  if (d.operations.update && d.permissions.update)
    routes.push({ path: `${base}/:id/edit`, element: guarded(d.permissions.update, pages.edit) });
  return routes;
}
