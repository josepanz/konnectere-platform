---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0002. Contrato KonnectereModule, integración build-time y Module Federation opcional

## Contexto y problema

El shell debe componer MFEs de equipos/repos distintos sin acoplarse a su implementación.

## Decisión

- Cada MFE es un paquete npm (Vite library mode) que exporta un manifest `KonnectereModule` (ver
  `packages/contracts`): `id`, `displayName`, `version`, `basePath`, `navigation`, `routes` (públicas y privadas con
  `RouteObject` de react-router), `permissions` e `init(ctx)`.
- Modo por defecto: el shell **importa los módulos en build-time** (type-safe, un solo bundle versionado, sin
  runtime de federación).
- Modo opcional: **Module Federation en runtime** (`@module-federation/vite`) con el **mismo contrato**: el remote
  expone `./module` cuyo default export es un `KonnectereModule`. Un registro JSON `[{ id, url, enabled }]`
  (`RemoteRegistry`, validado con zod) indica qué remotes cargar.
- `defineModule()` valida el manifest con zod fuera de producción.

## Consecuencias

- Build-time: el shell se recompila para actualizar un MFE; a cambio hay tipado y cero fallas de runtime por versión.
- MF: despliegue independiente real, pero más complejidad (versiones compartidas de React, fallos de red de remotes).
- Cambios del contrato siguen semver; un breaking change obliga a coordinar el shell y los MFEs.
