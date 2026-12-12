---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0007. Gitflow master/qa/develop y canales de semantic-release

## Decisión

- Ramas largas: `master` (producción, **no** `main`), `qa`, `develop`.
- `feature/*` y `bugfix/*`: desde `develop` hacia `develop`. `release/*`: desde `develop` hacia `qa` y luego `master`.
  `hotfix/*`: desde `master` hacia `master` con back-merge a `qa` y `develop`.
- semantic-release con Conventional Commits: `master` = estable (dist-tag `latest`), `qa` = prerelease `next`
  (canal `next`), `develop` = prerelease `beta` (canal `beta`). commitlint + husky + lint-staged validan en local.
- Imágenes Docker con la misma convención: `develop` publica `beta` + versión, `qa` publica `next` + versión y
  `master` publica `latest` + versión. No se publican tags por nombre de rama.

### Revisión 2026-12-12: canales `next` y `beta`

Los canales originales eran `rc` (qa) y `dev` (develop). Se renombran a `next` y `beta`, que son los dist-tags
habituales del ecosistema npm y los que consume el mecanismo de propagación de MFEs al shell (ADR 0011).
Las versiones ya publicadas con `-rc.N` y `-dev.N` (y los dist-tags `rc` y `dev`) **quedan como histórico**: no se
borran ni se republican. Desde esta revisión semantic-release numera `-next.N` y `-beta.N`.

- semantic-release 26 requiere Node >= 26.13: el job de release usa Node 26; el runtime de las apps sigue en Node 24.

### Revisión 2026-12-12: ramas largas no se borran al mergear

`scripts/enable-security-features.mjs` fija `delete_branch_on_merge=false`. Con `true`, el PR de promoción `qa` -> `master`
borraba la rama larga `qa`. Las ramas cortas (`feature/*`, `bugfix/*`, `fix/*`) se borran a mano o con `gh pr merge --delete-branch`.

### Publicación multi-paquete en este repo

Opciones: changesets, `multi-semantic-release`, o semantic-release de raíz con versión única.
Se elige **semantic-release de raíz con versionado en lockstep** (todos los paquetes comparten versión): es lo más
simple, usa un solo historial de commits y evita dependencias poco mantenidas. `@semantic-release/exec` fija la versión
en cada `package.json` (`scripts/set-version.mjs`) y publica con `pnpm -r publish --tag <canal>`.
El costo: un cambio en un paquete incrementa la versión de todos.

## Consecuencias

Cada repo consumidor usa su propio `release.config.cjs` (plantilla en `templates/release/`).
