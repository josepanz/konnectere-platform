---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0001. Polyrepo de nueve repositorios

## Contexto y problema

Konnectere compone sistemas internos (ERP/CRM/backoffice) a partir de micro frontends (MFE). Hace falta decidir
cómo organizar el código: monorepo único o un repositorio por pieza.

## Opciones consideradas

1. Monorepo con todo el ecosistema.
2. Polyrepo: un repo por MFE/BFF/librería, integrados por paquetes npm versionados.

## Decisión

Polyrepo de 9 repos: `konnectere-platform` (contratos, configuraciones, plantillas, compose, ADRs),
`konnectere-ui`, `konnectere-shell`, `konnectere-auth-web`/`-bff`, `konnectere-admin-web`/`-bff`, `konnectere-crm-web`/`-bff`.

## Consecuencias

- Bueno: despliegue y ciclo de vida independientes, límites de equipo claros, CI más rápido por repo.
- Malo: duplicación de plantillas (mitigada con `scripts/sync-templates.mjs` y plantillas vendoreadas) y
  coordinación de versiones del contrato (mitigada con semver estricto en `@konnectere/contracts`).
- Las plantillas de CI se copian en cada repo en vez de usar reusable workflows remotos: más robusto en repos privados.
