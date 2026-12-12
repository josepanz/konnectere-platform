---
status: aceptado
date: 2026-12-11
updated: 2026-12-12
deciders: José Panza
---

# 0005. Permisos con formato modulo:recurso.accion y fuente configurable

## Decisión

- Un permiso tiene formato `<modulo>:<recurso>.<accion>` (ej. `crm:contacts.read`, `admin:users.write`). El tipo
  `Permission` es `` `${string}:${string}.${string}` | 'platform:admin' ``.
- `platform:admin` es superpermiso: `hasPermission()` y `PermissionsGuard` lo respetan.
- La **fuente** de los permisos la resuelve `konnectere-auth-bff` por proveedor (`PERMISSIONS_SOURCE=claims|database|endpoint|merged`):
  - `claims`: se extraen de los claims del token del IdP con una ruta configurable (ej. Keycloak
    `resource_access.*.roles`, Auth0 `permissions`, Entra ID `roles`). Se conservan sólo los valores con formato válido.
  - `database`: tablas propias `role` / `permission` / `user_role` de auth-bff, por identidad (proveedor + subject) o
    email. Necesaria para IdPs sin roles (Google) y para el proveedor local.
  - `endpoint`: tras el login (y en cada refresh o al expirar el cache) auth-bff llama a una URL HTTP configurable
    (servicio de autorización propio, userinfo del IdP, endpoint de scopes de una API) para no inflar el access token.
    Ver ADR 0009.
  - `merged`: unión ordenada de varias fuentes (ej. `claims,endpoint`).
- Keycloak es sólo el IdP de ejemplo del entorno de desarrollo (`compose/keycloak`), con roles compuestos
  (`crm-manager`, `crm-viewer`, `platform-admin`); no es requisito de la plataforma.
- `konnectere-admin-bff` administra usuarios y roles según el origen configurado y mantiene su propio log de auditoría.
- Los permisos se aplican en el BFF (autoridad) y se usan en el front sólo para mostrar/ocultar (`NavItem.permission`).

## Consecuencias

Un nuevo módulo define sus permisos (en el IdP o en la base de auth-bff) y los lista en su manifest (`permissions`).
Con `claims`, un cambio de rol se refleja en el próximo login o refresh; con `database`, en el próximo login.
