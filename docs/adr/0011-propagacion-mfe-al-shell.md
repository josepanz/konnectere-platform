---
status: aceptado
date: 2026-12-12
deciders: José Panza
---

# 0011. Propagación de MFEs al shell por palabras clave

## Contexto

El shell importa cada MFE como dependencia npm (alias `@konnectere/<id>-web`, ADR 0006). Cuando un MFE publica una
versión nueva, alguien tiene que subirla en el shell. Hacerlo a mano se olvida; hacerlo siempre inunda de PRs.

## Decisión

La propagación es **opt-in por PR**, con palabras clave entre corchetes (sin distinguir mayúsculas) en el título, la
descripción del PR mergeado que originó el commit o en cualquiera de sus commits:

| Palabra                   | Efecto                                                    |
| ------------------------- | --------------------------------------------------------- |
| `[auto-merge]`            | PR en el shell que se mergea solo cuando pasan los checks |
| `[mr]` o `[pr]`           | PR en el shell abierto para revisión                      |
| `[skip]` o `[no-install]` | No hace nada; anula cualquier otra palabra                |
| (ninguna)                 | No hace nada                                              |

Reglas: si hay `[mr]` y `[auto-merge]` gana `[mr]` (el más conservador); en el canal `latest` (master) `[auto-merge]`
se degrada a `[mr]`: producción siempre se revisa.

Flujo:

1. `mfe-notify.yml` (en cada MFE) corre al terminar el workflow Release y compara la versión de `package.json` antes y
   después de semantic-release. Si subió y hay palabra clave, envía `repository_dispatch` (`event_type: mfe-release`,
   payload `{package, version, channel, mode}`) al repo del shell con el secret `PACKAGES_TOKEN` (scope `repo`).
2. `mfe-bump.yml` (en el shell, también `workflow_dispatch` manual) usa `concurrency: mfe-bump-<destino>-<paquete>` sin cancelar (ver "Concurrencia"),
   crea `mfe/<id>-web-<versión>` desde la rama destino, instala la versión exacta con el alias
   `@konnectere/<id>-web@npm:@josepanz/konnectere-<id>-web@<versión>`, commitea `chore(mfe): <paquete> <versión>` y abre el PR
   (si ya hay uno abierto del mismo paquete hacia el mismo destino, lo actualiza). En `auto-merge` consulta los checks con
   `gh` y mergea con merge commit (el auto-merge nativo no existe en repos privados del plan Free).
3. Si el MFE no está registrado en el shell el bump **no lo registra**: falla indicando que primero hay que usar `pnpm mfe:add`.

Destino por canal: `beta`/develop -> `develop`, `next`/qa -> `qa`, `latest`/master -> `master`.

Equivalente GitLab: `templates/gitlab/mfe-notify.yml` (dispara un pipeline del shell) y job `mfe-bump` con `resource_group`.
Scripts en Node, testeados con vitest: `scripts/mfe/{lib,notify,bump,drift}.mjs`.

## Concurrencia

GitHub Actions conserva **un solo run pendiente por grupo** y cancela los demás pendientes aunque `cancel-in-progress` sea
`false`. Con el grupo `mfe-bump-<destino>` tres dispatches casi simultáneos dejaban uno cancelado y se perdía un bump
(ocurrió con admin-web). El grupo incluye ahora el paquete: `mfe-bump-<destino>-<paquete>`; sólo se serializan los bumps
del mismo paquete y destino, y esos sí son reemplazables entre sí.

Como bumps de paquetes distintos corren en paralelo y editan los mismos `package.json` y lock del destino, el primero
en mergear deja desactualizados a los otros. `bump.mjs` siempre arma la rama con `checkout -B` desde el destino actual
(equivale a un rebase y un force push), pero eso sólo ocurría al arrancar; si el destino se movía mientras esperaba los
checks, `gh pr merge` fallaba por conflicto. Ahora `mergeWithRetry` detecta ese fallo (y sólo ése), rehace la rama sobre
el destino vigente, espera los checks del nuevo commit y reintenta (hasta 3 intentos). Si tras el rebase el destino ya
tiene la versión, termina sin error.

### Refresco de PRs en modo `mr`

`mergeWithRetry` sólo cubre `auto-merge`. Un PR en modo `mr` queda abierto para revisión y, si otro bump mergea al mismo
destino, queda "not mergeable" (conflicto en `package.json` y lock; pasó en master del shell con dos bumps). El workflow
`mfe-refresh.yml` (sólo shell; job `mfe-refresh` en GitLab) corre en cada push a `develop`/`qa`/`master` que toque esos
archivos, o a mano, y ejecuta `node scripts/mfe/bump.mjs --refresh <rama> [--provider gitlab]`: lista los PRs/MRs abiertos
hacia la rama con head `mfe/*`, detecta los que están en conflicto o atrasados (`mergeable`/`mergeStateStatus` en GitHub,
reintentando si viene `UNKNOWN`; `has_conflicts`/`detailed_merge_status` en GitLab) y rehace cada rama con `prepareBranch`.
Paquete y versión salen del título `chore(mfe): <paquete> <versión>` y el canal del destino. Los PRs en `auto-merge` se
omiten (su run ya reintenta). Concurrencia por rama destino. Lógica pura en `bump.mjs` (`parseBumpTitle`,
`selectRefreshTargets`, `isStale*`), testeada en `bump.test.mjs`.

## Por qué no se hace siempre

Cada merge a `develop` produce una `-beta.N`: propagarlas todas generaría un PR por cada merge de cada MFE (ruido, minutos
de CI y un historial ilegible en el shell). Con palabra clave, quien sabe que el cambio debe verse integrado lo pide.

## Excepción al gitflow

El gitflow (ADR 0007) manda que todo llegue a `qa` y `master` desde `develop` mediante `release/*`. Los PRs del bot de
propagación van **directo** a `qa` y `master` (sólo cambian `package.json` y `pnpm-lock.yaml` del shell). Es la única
excepción; cada PR queda linkeado al release del MFE y los que apuntan a `master` siempre se revisan a mano.

## Reporte de atraso

`mfe-drift-report.yml` (shell, apagado por defecto: `vars.MFE_DRIFT_REPORT == 'true'` a nivel de job) compara cada semana,
por MFE registrado y rama larga, la versión instalada con la del dist-tag de su canal y mantiene un único issue con
label `mfe-drift` que se cierra cuando no hay atraso.
