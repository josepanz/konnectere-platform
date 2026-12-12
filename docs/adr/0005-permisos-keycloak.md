---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0005. Permisos en Keycloak con formato modulo:recurso.accion

## Decisión

- Keycloak es la fuente de verdad de identidad y roles.
- Un permiso es un **client role** con formato `<modulo>:<recurso>.<accion>` (ej. `crm:contacts.read`,
  `admin:users.write`). El tipo `Permission` es `` `${string}:${string}.${string}` | 'platform:admin' ``.
- `platform:admin` es superpermiso: `hasPermission()` y `PermissionsGuard` lo respetan.
- Roles compuestos (ej. `crm-manager`, `crm-viewer`, `platform-admin`) agrupan permisos; ver `compose/keycloak/konnectere-realm.json`.
- `konnectere-auth-bff` aplana `resource_access.*.roles` en `Session.permissions`.
- `konnectere-admin-bff` administra usuarios y roles vía Keycloak Admin API y mantiene su propio log de auditoría.
- Los permisos se aplican en el BFF (autoridad) y se usan en el front sólo para mostrar/ocultar (`NavItem.permission`).

## Consecuencias

Un nuevo módulo define sus permisos como client roles y los lista en su manifest (`permissions`).
