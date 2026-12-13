---
status: aceptado
date: 2026-12-13
deciders: José Panza
---

# 0015. Promoción del shell entre ramas y guarda de canal

## Contexto

En el shell, `develop`, `qa` y `master` difieren a propósito en `package.json`, `pnpm-lock.yaml` y `CHANGELOG.md`: cada rama
lleva su propia versión (`-beta.N`, `-next.N`, estable), las dependencias `@konnectere/*-web` de su canal y las notas de su
release. Un PR normal `develop`→`qa` o `qa`→`master` arrastra esos tres archivos de la rama origen y llevó versiones beta a
qa y master.

## Decisión

1. **Promoción mecánica** (`scripts/mfe/promote.mjs`, workflow `mfe-promote.yml`): corta `prom/<from>-to-<to>` desde el destino,
   mergea el origen con `--no-commit`, restaura los tres archivos desde el destino y abre el PR. Cubre promoción
   (`develop`→`qa`, `qa`→`master`) y back-merge (`master`→`qa`, `qa`→`develop`). El PR se mergea con merge commit.
2. **Guarda de canal** (`scripts/mfe/channel-guard.mjs`), como paso del job `verify` de `ci.yml` (GitHub) y job `mfe-channel-guard` (GitLab): en PRs hacia `qa` y `master` falla si
   el PR cambia una dependencia `@konnectere/*-web` a una versión de otro canal. `qa` acepta estables y `-next.N`; `master`
   sólo estables. Sólo mira lo que el PR cambia respecto del destino, así que no reporta deuda previa.
3. Ambos se instalan con `sync-templates --kind web --shell`.

## Alternativas

- **Merge driver `ours` + `.gitattributes`**: descartado como mecanismo único. Los drivers viven en la configuración local de
  git y el merge de un PR lo hace GitHub en el servidor, que no los respeta.
- **Guarda como workflow aparte y check requerido**: el ruleset común sólo exige `verify` y se aplica a todos los repos. Por eso
  la guarda es un paso dentro de `verify` (solo en PRs hacia qa/master): queda bloqueante sin tocar los rulesets.

## Consecuencias

- Los PR de promoción no cambian `package.json`, el lock ni el CHANGELOG: el release de cada rama sigue siendo de
  semantic-release y los MFE llegan por `mfe-bump`.
- Si el origen no aporta nada más que esos archivos, `promote.mjs` no abre PR.
- Conflictos fuera de los tres archivos abortan el script: se resuelven a mano en la rama `prom/*`.
- GitLab: `templates/gitlab/mfe-promote.yml` trae el job de guarda en MRs y un job manual de promoción (`promote.mjs
--provider gitlab`, MR por push options, variable `MFE_BUMP_TOKEN`).
