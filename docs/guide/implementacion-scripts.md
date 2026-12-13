# Implementación: cómo usar cada herramienta de tooling

Guía paso a paso para usar los scripts de `konnectere-platform`, desde cero. Los detalles de flags, códigos de salida y fuentes están en [referencia-scripts.md](./referencia-scripts.md). Los diagramas de flujo están en [flujos-scripts.md](./flujos-scripts.md) y los errores en [troubleshooting-scripts.md](./troubleshooting-scripts.md).

Convenciones: `<ruta-platform>` es la carpeta local de `konnectere-platform`; `<ruta-repo>` es la del repo consumidor. Ningún token se escribe en comandos ni en archivos: se nombran variables, se configuran fuera de la terminal.

---

## 1. Prerrequisitos

| Requisito                                        | Para qué                                                                 | Cómo verificar                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Node 24 (`.nvmrc` = `24`; `engines.node` `>=24`) | Todos los scripts                                                        | `node -v`                                                          |
| pnpm (`packageManager` = `pnpm@12.29.0`)         | Tests del tooling y `pnpm build` en el repo consumidor                   | `pnpm -v`                                                          |
| `gh` CLI autenticado                             | apply-rulesets, enable-security-features, notify y bump en GitHub, drift | `gh auth status` (muestra el estado; no imprime el token completo) |
| git                                              | bump (crea ramas, hace push)                                             | `git --version`                                                    |
| Permiso de administración en el repo destino     | apply-rulesets, enable-security-features                                 | Lo confirma GitHub al primer intento                               |

Variables de entorno (**sólo nombres**; sus valores se configuran en el entorno o en los secrets del CI):

| Variable                             | Dónde se define                                                                       | Usada por                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `GH_TOKEN`                           | Entorno local o secret del workflow                                                   | `gh` en notify, bump, drift                                 |
| `PACKAGES_TOKEN`                     | Secret de GitHub (PAT con scope `repo`, y `read:packages` para consultar el registro) | Workflows `mfe-notify`, `mfe-bump`, `drift`                 |
| `NODE_AUTH_TOKEN`                    | Workflows (lo toma pnpm y el paso de npm)                                             | bump (pnpm install), drift (consulta de dist-tags), publish |
| `MFE_BUMP_TOKEN`                     | Variable de CI de GitLab (scope `api`; bump además `write_repository`)                | notify y bump en GitLab                                     |
| `MFE_SHELL_REPO`                     | Variable de repo (opcional, default en código)                                        | notify (GitHub)                                             |
| `MFE_SHELL_PROJECT`, `MFE_SHELL_REF` | Variables de CI de GitLab                                                             | notify (GitLab)                                             |
| `MFE_DRIFT_REPORT`                   | Variable de repo del shell (`true` para activar)                                      | `mfe-drift-report.yml`                                      |
| `MFE_REQUIRED_CHECKS`                | Opcional, en el workflow del shell                                                    | bump                                                        |

Instalación de dependencias del tooling (sólo para los tests; sync-templates y check-bundle-size usan módulos de Node y no lo necesitan):

```bash
cd <ruta-platform>
pnpm install --frozen-lockfile
pnpm test:scripts
```

---

## 2. sync-templates en un repo consumidor

Caso: sincronizar `konnectere-crm-web` (un MFE) con las plantillas del platform.

**Paso 1.** Verificar qué cambiaría, sin escribir:

```bash
node <ruta-platform>/scripts/sync-templates.mjs <ruta-repo> --kind web --mfe --name konnectere-crm-web --dry-run
```

La primera línea de salida indica cuántos archivos se escribirían y cuántos se conservan. Los conservados aparecen listados como `conservado: <ruta>`.

**Paso 2.** Ejecutar la sincronización:

```bash
node <ruta-platform>/scripts/sync-templates.mjs <ruta-repo> --kind web --mfe --name konnectere-crm-web
```

**Paso 3.** Revisar el diff del repo. Lo que se conserva por diseño no cambia:

- Archivos con la marca `konnectere:keep` en su contenido.
- `.npmrc`, `pnpm-workspace.yaml`, `bundle-budget.json`, `.gitleaks.toml`, `.trivyignore`, `.jscpd.json`, `sonar-project.properties`, `.gitlab/ci/extensions.yml`: sólo se crean si faltan.
- `.agents/rules/architecture.md`: reglas de dominio del repo, nunca se pisa.

**Paso 4.** Para un BFF, revisar si se detectó migración. Se activa si el Dockerfile tiene el target `migrate` o si existe `job-migrate.yaml` bajo `k8s/`. Para forzarla: agregar `--migrate`. Para el módulo: `--module <id>` si el nombre del repo no alcanza (`konnectere-<id>-bff`).

**Paso 5.** El shell se sincroniza con `--kind web --shell` (no `--mfe`). Las dos flags son excluyentes.

**Paso 6.** El MFE debe estar registrado en el `package.json` del shell con el alias `@konnectere/<id>-web`. El bump **no registra MFEs nuevos**: falla si el alias no existe. Los mensajes de error mencionan `pnpm mfe:add <id>`, que existe en el `package.json` del repo del shell (`konnectere-shell`).

---

## 3. Propagación de MFEs: notify y bump

### 3.1 Del lado del MFE

**Paso 1.** Asegurar que el MFE tiene el workflow: `sync-templates ... --mfe` (sección 2). Para GitLab, el mismo comando agrega `.gitlab/ci/mfe-notify.yml`.

**Paso 2.** Configurar los secrets/variables del MFE (nombres): `PACKAGES_TOKEN` (GitHub) o `MFE_BUMP_TOKEN`, `MFE_SHELL_PROJECT` y `MFE_SHELL_REF` (GitLab). `MFE_SHELL_REPO` es opcional en GitHub.

**Paso 3.** Pedir la propagación en el PR de origen (título, descripción o cualquier commit, sin distinguir mayúsculas):

| Palabra clave             | Efecto                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------ |
| `[auto-merge]`            | El shell mergea el PR solo cuando pasan los checks. En `master` se degrada a `[mr]`. |
| `[mr]` o `[pr]`           | El shell abre el PR para revisión manual.                                            |
| `[skip]` o `[no-install]` | No se propaga, aunque haya otras palabras.                                           |
| (ninguna)                 | No se propaga.                                                                       |

Si hay `[mr]` y `[auto-merge]` a la vez, gana `[mr]`. Detalle en [flujos-scripts.md](./flujos-scripts.md).

**Paso 4.** Probar la decisión sin despachar, en una carpeta con un `package.json` cuyo nombre sea `@josepanz/konnectere-<id>-web`:

```bash
MFE_BRANCH=develop MFE_RELEASED=true MFE_VERSION=1.2.0-beta.1 MFE_MODE=mr \
  node <ruta-platform>/scripts/mfe/notify.mjs --dry-run
```

`MFE_MODE` salta la lectura del PR, así que sirve para probar sin GitHub.

### 3.2 Del lado del shell

**Paso 5.** El shell necesita el workflow: `sync-templates ... --kind web --shell`. Esto agrega `mfe-bump.yml`, `mfe-drift-report.yml` y `scripts/mfe/*`.

**Paso 6.** El MFE debe estar registrado en el `package.json` del shell con el alias `@konnectere/<id>-web`. El bump **no registra MFEs nuevos**: falla si el alias no existe. Los mensajes de error mencionan `pnpm mfe:add <id>`, pero ese script no existe en este repo; verificarlo en el repo del shell antes de usarlo (ver limitaciones en la referencia).

**Paso 7.** Validar el plan sin tocar nada (no requiere red):

```bash
MFE_PACKAGE=@josepanz/konnectere-crm-web MFE_VERSION=1.2.0-next.3 MFE_CHANNEL=next MFE_MODE=auto-merge \
  node <ruta-platform>/scripts/mfe/bump.mjs --dry-run
```

**Paso 8.** Disparo real. Automático: el MFE envía `repository_dispatch` `mfe-release`. Manual, desde el repo del shell con la CLI de `gh` (**escribe en GitHub**; ejecutar sólo con intención):

```bash
gh workflow run mfe-bump.yml -R <owner>/<shell> \
  -f package=@josepanz/konnectere-crm-web -f version=1.2.0-next.3 -f channel=next -f mode=mr
```

**Paso 9.** Revisar el PR creado hacia la rama destino (`develop`, `qa` o `master`). En `auto-merge`, el workflow espera `verify` (y `e2e` si `ci.yml` define ese job) y mergea con merge commit.

### 3.3 Reporte de atraso (opcional)

**Paso 10.** En el shell, activar el reporte. Es un cambio de configuración en GitHub; ejecutar con intención:

```bash
gh variable set MFE_DRIFT_REPORT -b true -R <owner>/<shell>
```

El reporte corre los lunes a las 12:00 UTC y mantiene un único issue con el label `mfe-drift`. Para probarlo localmente (lectura de red, sin escribir issues), con las ramas disponibles:

```bash
git fetch origin develop qa master
node <ruta-platform>/scripts/mfe/drift.mjs --dry-run
```

---

## 4. Rulesets de ramas

Requisito: plan de GitHub que permita rulesets en el repo. En plan Free, los repos privados devuelven HTTP 403 y el script sale con 0 sin aplicar nada.

**Paso 1.** Simular (no consulta la red):

```bash
node <ruta-platform>/scripts/apply-rulesets.mjs <owner>/<repo> --dry-run
```

En dry-run se consulta (lectura) qué rulesets existen: aparece `PUT` si el ruleset ya existe y `POST` si no (si no puede listar, avisa y asume `POST`). Un flag desconocido (por ejemplo `--dry-rn`) aborta con código 2 antes de hacer nada.

**Paso 2.** Aplicar a un repo:

```bash
node <ruta-platform>/scripts/apply-rulesets.mjs <owner>/<repo>
```

**Paso 3.** Cuando el plan lo permita, aplicar a todo el ecosistema:

```bash
node <ruta-platform>/scripts/apply-rulesets.mjs --all
```

Los rulesets son `protect-develop`, `protect-qa` y `protect-master`. Ver `templates/github/rulesets/`.

---

## 5. Security features

**Paso 1.** Simular. Lee la visibilidad del repo y no escribe:

```bash
node <ruta-platform>/scripts/enable-security-features.mjs <repo> --dry-run
```

**Paso 2.** Aplicar. Es idempotente sólo para secret scanning y push protection, y sólo en repos públicos. Los demás pasos siempre se envían:

```bash
node <ruta-platform>/scripts/enable-security-features.mjs <repo>
```

**Paso 3.** Revisar en el repo que los merges quedaron en sólo merge commit y sin borrado automático de ramas.

**Paso 4.** Secret scanning y push protection en repos privados requieren GitHub Advanced Security. El script no los toca en privados (ver ADR 0014).

---

## 6. check-bundle-size

**Paso 1.** Copiar el presupuesto al repo, sólo si no existe (la plantilla se crea con `sync-templates`):

```bash
cp <ruta-platform>/templates/repo/bundle-budget.json <ruta-repo>/bundle-budget.json
```

Editar `entries` según el build: `include` (globs), `exclude`, y los límites `gzipKb` y `brotliKb`. `optional: true` evita fallar si no hay archivos.

**Paso 2.** Ejecutar después del build:

```bash
cd <ruta-repo>
pnpm build
node <ruta-platform>/scripts/check-bundle-size.mjs --budget bundle-budget.json --root .
```

**Paso 3.** Opciones para CI (ver la plantilla `ci-web.yml`, paso "Presupuesto de bundle"):

```bash
node <ruta-platform>/scripts/check-bundle-size.mjs --out bundle-size.json --markdown-out bundle-report.md
node <ruta-platform>/scripts/check-bundle-size.mjs --base <ruta-base>/bundle-size.json --markdown-out bundle-report.md
```

`--base` agrega la diferencia contra la última corrida verde de la rama base. Si el archivo no se puede leer, el script avisa y sigue.

**Paso 4.** Interpretar el código de salida: 0 todo dentro de presupuesto; 1 alguna entrada excede o no tiene archivos (y no es `optional`); 2 error de uso o de presupuesto.

---

## 7. publish-with-retry y set-version

Ambos se ejecutan dentro de `semantic-release`. No hace falta invocarlos a mano.

- `set-version.mjs` lo llama el `prepareCmd` del root (`release.config.cjs:18`) y reescribe `packages/*/package.json`.
- `publish-with-retry.mjs` lo llama el `publishCmd` del root (`release.config.cjs:19`, con `--recursive`) o de una librería (`templates/release/release-lib.config.cjs:17`). El dist-tag sale del canal de la rama: `develop` es `beta`, `qa` es `next`, `master` es `latest`.

Para revisar el comportamiento sin publicar, leer el código y los tests de referencia. No ejecutar `publish-with-retry` ni `set-version` fuera de CI: publican o reescriben archivos.

---

## 8. Caso de uso completo: un MFE nuevo de principio a fin

Escenario: crear `konnectere-crm-web`, registrarlo en el shell y propagar una versión `beta`.

1. **Crear el repo** `konnectere-crm-web` y clonarlo.
2. **Sincronizar el MFE**: `node <ruta-platform>/scripts/sync-templates.mjs <ruta-repo> --kind web --mfe --name konnectere-crm-web`. Revisar el diff y commitear (lo hace el equipo).
3. **Configurar los secrets** del MFE (`PACKAGES_TOKEN`, o las variables de GitLab) por nombre, en la UI del proveedor.
4. **Registrar el MFE en el shell**: ejecutar `pnpm mfe:add crm-web` en el repo del shell (script `mfe:add` de su `package.json`), o agregar el alias `@konnectere/crm-web` a mano.
5. **Sincronizar el shell** si todavía no lo está: `node <ruta-platform>/scripts/sync-templates.mjs <ruta-shell> --kind web --shell --name konnectere-shell`.
6. **Probar la decisión** en el MFE sin despachar (paso 4 de la sección 3.1).
7. **Abrir el PR de origen** hacia `develop` con `[auto-merge]` en el título. Al mergearlo, el workflow `Release` publica `1.2.0-beta.1` con dist-tag `beta`.
8. **Propagación**: `mfe-notify` detecta la versión nueva, encuentra la palabra clave y dispara `mfe-release` al shell. `mfe-bump` instala la versión exacta, abre el PR hacia `develop` y, con `auto-merge`, espera `verify` y mergea.
9. **Verificar el shell**: el alias apunta a `npm:@josepanz/konnectere-crm-web@1.2.0-beta.1`.
10. **Promover a `qa`** con `[mr]` en el PR de origen. El shell abre el PR para revisión; no mergea solo.
11. **Producción** (`master`, dist-tag `latest`): `[auto-merge]` se degrada a `mr`, siempre con revisión manual.
12. **Atraso**: si se activa `MFE_DRIFT_REPORT`, el lunes siguiente el reporte mostrará cualquier MFE del shell que quede detrás de su canal.
13. **Seguridad del repo nuevo**: `enable-security-features.mjs <owner>/konnectere-crm-web` y `apply-rulesets.mjs <owner>/konnectere-crm-web` (si el plan lo permite).
14. **Bundle**: si el build tiene `bundle-budget.json`, el paso de CI `check-bundle-size` falla al exceder el presupuesto.
