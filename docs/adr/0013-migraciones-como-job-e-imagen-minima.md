---
status: aceptado
date: 2026-12-12
deciders: José Panza
---

# 0013. Migraciones como Job y runtime mínimo

## Contexto

La imagen de un BFF con Prisma llevaba la CLI de Prisma (y todo su árbol, más Node con npm/corepack/yarn) para ejecutar
`prisma migrate deploy` como `initContainer` de cada pod y en el `command` del compose. Eso engordaba la imagen de runtime
(baseline de `konnectere-content`: 789 MB), ejecutaba la migración una vez por réplica y mezclaba permisos de DDL con los
de la app.

## Decisión

Dos targets en el `Dockerfile` del BFF (opt-in; lo adopta quien tenga Prisma):

- **`migrate`**: Node + tini + sólo la CLI de Prisma y su cierre de dependencias (instalada desde el mismo lockfile),
  `prisma/` y `prisma.config.ts`. `CMD prisma migrate deploy` (idempotente). Se publica como `ghcr.io/<repo>-migrate` con los
  mismos tags que la imagen de la app.
- **`runtime`** (última etapa, por defecto): sin la CLI de Prisma (pasa a `devDependencies`), instalación `--prod
--ignore-scripts`, sin compiladores de consultas de otros motores ni sourcemaps, y base Node sin npm/corepack/yarn aplanada
  en una capa.

En Kubernetes la migración es un **Job** (`k8s/components/migrate`, incluido por cada overlay), no un `initContainer`:
límites de recursos, `securityContext` restrictivo y una NetworkPolicy que sólo permite DNS y 5432. Va en un componente y no
en la base para que los labels/selectors del Deployment (Service, PDB, NetworkPolicy) no abarquen los pods del Job.
`deploy.yml` borra el Job anterior (`spec.template` es inmutable), aplica sólo el Job, espera a que termine y recién después
aplica el resto y espera el rollout: **si el Job falla, falla el despliegue y el Deployment no se toca**. Compose levanta
`content-migrate` y la app depende de él con `service_completed_successfully`.

Las migraciones deben seguir siendo compatibles con la versión anterior de la app (expandir/contraer): durante el rollout
conviven pods viejos con el esquema nuevo.

Las plantillas son opt-in: `sync-templates` activa los bloques `# konnectere:if migrate` al detectar el target `migrate` en el
Dockerfile destino o un `job-migrate.yaml` bajo `k8s/` (o con `--migrate`).

El CI del BFF suma `image-smoke`: construye `migrate` y `runtime` (también con `WITH_FCM=true`), corre la migración contra un
Postgres real (dos veces), levanta el runtime con Redis y espera `/health` y `/health/ready` (que consulta la base), y publica
en el summary el tamaño de las imágenes frente al baseline.

## Corrección incluida

`deploy.yml` fijaba la imagen con `kustomize edit set image <nombre corto>=...`, pero los `images:` de la base ya habían
reescrito el nombre a `ghcr.io/...:0.0.0`, así que el override no encontraba nada y se desplegaba el tag `0.0.0`. Ahora se
fija por el nombre completo `ghcr.io/<repo>`.

## Plantilla única

`templates/docker/Dockerfile.bff` es la técnica de imagen mínima de este ADR para todos los BFFs (rootfs aplanado sin
npm/corepack/yarn, `apk upgrade`, targets `runtime` y `migrate`); los bloques `migrate` se activan igual que el resto
(`--migrate` o detección). `ARG WITH_FCM` es genérico: sin dependencias opcionales no tiene efecto. Los repos ya no
necesitan `konnectere:keep` en su Dockerfile.

## Consecuencias

El runtime ya no puede migrar: quien lo ejecute fuera de k8s/compose debe correr la imagen `-migrate` antes. Los BFFs sin
Prisma no cambian. El riesgo del target `migrate` es el `pnpm install --offline` que resuelve la CLI desde el store del
lockfile: lo cubre `image-smoke`.
