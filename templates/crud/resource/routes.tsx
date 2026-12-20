import { lazy } from 'react';
import type { RouteObject } from 'react-router';
import { resourceRoutes } from '../_kit/routes';
import { __res__Resource } from './resource';

/** Rutas de __file__ (relativas al basePath del módulo), con carga diferida. */
export const __res__Routes: RouteObject[] = resourceRoutes(__res__Resource, {
  list: lazy(() => import('./list-page')),
  detail: lazy(() => import('./detail-page')),
  form: lazy(() => import('./form-page')),
  edit: lazy(() => import('./edit-page')),
});
