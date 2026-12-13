# Flujos de los scripts de tooling

Diagramas de los tres flujos principales. Cada diagrama tiene una línea de descripción y la fuente de cada decisión. Las rutas son relativas a la raíz de `konnectere-platform`.

---

## (a) Flujo de sync-templates: qué lee, qué escribe y qué valida

Describe cómo `scripts/sync-templates.mjs` decide qué copiar a un repo destino. Lee las plantillas de `templates/` y el destino (existencia, `Dockerfile`, `k8s/`, marcadores). Escribe sólo bajo la carpeta destino, y nada en `--dry-run`. Valida combinaciones de flags, el `--kind`, la existencia del destino y el módulo de los BFF.

```mermaid
flowchart TD
  A["CLI: repoPath, kind, name, module, mfe o shell, migrate, dry-run"] --> B{"Falta repoPath o kind?"}
  B -- si --> X["Imprime uso, sale con 2"]
  B -- no --> C["planFor valida: mfe solo lib o web, shell solo web, mfe y shell excluyentes, kind valido"]
  C --> D["Valida destino existente y resuelve modulo: flag, ARG MODULE_ID del Dockerfile o nombre del repo"]
  D --> E["detectMigrate: target migrate en Dockerfile o job-migrate.yaml en k8s"]
  E --> F["Por cada entrada del plan: expandir carpeta en archivos"]
  F --> G{"isKept: create-only, k8s existente en shell, marcador konnectere keep, CREATE_ONLY_FILES"}
  G -- si --> K["Registra como conservado"]
  G -- no --> H["personalize: bloques if migrate mfe shell, REPO_NAME, nombres k8s e imagen, /api/mod/ al modulo"]
  H --> I{"dry-run?"}
  I -- si --> J["Cuenta como escrito, no escribe"]
  I -- no --> L["mkdir y writeFile en el destino"]
  J --> M["Resumen: N escritos, M conservados"]
  L --> M
  K --> F
```

Fuentes: parseArgs `scripts/sync-templates.mjs:22-38`; planFor y validaciones `:150-164`; resolveModule `:232-240`; detectMigrate `:243-252`; isKept `:278-284`; personalize `:254-275`; escritura `:324-327`; resumen `:343-346`. Listas de archivos `:49-147`.

---

## (b) Flujo mfe-notify a mfe-bump, con las palabras clave

Describe cómo un release de MFE llega al shell. `notify` (en el MFE) decide con las palabras clave del PR de origen y despacha `mfe-release`. `bump` (en el shell) instala la versión exacta y abre o mergea el PR. Sólo `[auto-merge]` mergea solo.

```mermaid
sequenceDiagram
  participant MFE as CI del MFE
  participant N as notify.mjs
  participant SH as CI del shell
  participant B as bump.mjs
  participant PR as PR del shell
  MFE->>N: MFE_RELEASED, MFE_VERSION, MFE_BRANCH, MFE_SHA
  alt sin release nuevo
    N-->>MFE: none (no publico version)
  else release nuevo
    N->>N: lee commit, PR o MR mergeado, commits (solo si no hay MFE_MODE)
    N->>N: parseKeywords y decideMode
    alt skip o sin palabra clave
      N-->>MFE: none, sale con 0
    else mr o auto-merge
      N->>SH: repository_dispatch mfe-release o pipeline en GitLab
    end
  end
  SH->>B: MFE_PACKAGE, MFE_VERSION, MFE_CHANNEL, MFE_MODE
  B->>B: planBump: destino, alias, rama, latest fuerza mr
  B->>PR: push de la rama y PR (gh en GitHub, push options en GitLab)
  alt modo auto-merge en GitHub
    B->>B: espera checks requeridos, 25 min como maximo
    B->>PR: gh pr merge con merge commit, reintenta hasta 3 si hay conflicto
  else modo mr
    B-->>PR: queda abierto para revision
  end
```

Decisión de palabras clave (dentro de `notify`):

```mermaid
flowchart TD
  T["Textos del PR o MR mergeado: commit, titulo, cuerpo y commits"] --> P["parseKeywords: sin distinguir mayusculas, busqueda por inclusion"]
  P --> S{"Algun texto con skip o no-install?"}
  S -- si --> N1["none: se anula todo"]
  S -- no --> R{"Algun texto con mr o pr?"}
  R -- si --> MR["modo mr"]
  R -- no --> AM{"Algun texto con auto-merge?"}
  AM -- si --> AUTO["modo auto-merge"]
  AM -- no --> N2["none: sin palabra clave"]
  AUTO --> L{"canal latest, o sea master?"}
  L -- si --> DEG["se degrada a mr"]
  L -- no --> OUT["se despacha auto-merge"]
```

Efecto de cada palabra clave:

| Palabra clave             | Efecto                                                                                        | Fuente                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `[auto-merge]`            | Modo `auto-merge`: el shell espera checks y mergea con merge commit. En `latest` pasa a `mr`. | `scripts/mfe/lib.mjs:23-31`, `:45`, `:47-49`; `scripts/mfe/bump.mjs:232-246` |
| `[mr]` o `[pr]`           | Modo `mr`: el shell abre el PR y no mergea. Gana sobre `[auto-merge]`.                        | `scripts/mfe/lib.mjs:23-31`, `:44`                                           |
| `[skip]` o `[no-install]` | Anula todo: no hay dispatch.                                                                  | `scripts/mfe/lib.mjs:42`                                                     |
| Ninguna                   | No hay dispatch, sale con 0.                                                                  | `scripts/mfe/lib.mjs:46`                                                     |

Notas:

- La búsqueda es por inclusión de la cadena en minúsculas. Un `[mr]` dentro de cualquier commit del PR cuenta.
- `MFE_MODE` (opcional) se usa como texto forzado y no lee el PR (`scripts/mfe/notify.mjs:129`; `lib.mjs:63`).
- `bump` aplica otra regla: si el destino es `master` y el modo es `auto-merge`, lo cambia a `mr` (`scripts/mfe/lib.mjs:93`).
- El shell **no** mergea en GitLab con esta lógica: el MR se crea con push options y se usa `merge_when_pipeline_succeeds` (`scripts/mfe/bump.mjs:188-200`).

Fuentes del flujo: `templates/github/workflows/mfe-notify.yml:8-12` (disparo tras `Release`), `:48` (ejecución). `templates/github/workflows/mfe-bump.yml:8-30` (disparo), `:67` (ejecución). `templates/gitlab/mfe-notify.yml:19-31`, `templates/gitlab/mfe-bump.yml:5-18`. Lectura de textos: `scripts/mfe/notify.mjs:32-50` (GitHub), `:64-80` (GitLab). Dispatch: `:153-170`. Bump: `scripts/mfe/bump.mjs:249-285`; espera de checks `:93-117`; reintento de merge `:69-84`.

---

## (c) Canales de publicación: develop = beta, qa = next, master = latest

Describe cómo cada rama larga de un MFE o paquete se publica con su dist-tag y dónde se propaga en el shell. La rama del shell tiene el mismo nombre que la del MFE.

```mermaid
flowchart LR
  D["Rama develop"] -->|"semantic-release, prerelease beta"| TB["dist-tag beta"]
  Q["Rama qa"] -->|"semantic-release, prerelease next"| TN["dist-tag next"]
  M["Rama master"] -->|"sin canal, default latest"| TL["dist-tag latest"]
  TB -->|"notify: canal beta a develop"| SD["Shell develop"]
  TN -->|"notify: canal next a qa"| SQ["Shell qa"]
  TL -->|"notify: canal latest a master, auto-merge pasa a mr"| SM["Shell master"]
```

Dónde se define cada parte:

| Parte                                       | Definición                                                                       | Fuente                                                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Rama a canal de dist-tag, root del platform | `master` sin canal (default `latest`), `qa` canal `next`, `develop` canal `beta` | `release.config.cjs:6-10`, `:3` (default `latest`)                                                                     |
| Rama a canal, paquetes de librería          | Igual                                                                            | `templates/release/release-lib.config.cjs:5-9`, `:17`                                                                  |
| Rama a canal, scripts de MFE                | `develop` a `beta`, `qa` a `next`, `master` a `latest`                           | `scripts/mfe/lib.mjs:4`                                                                                                |
| Canal a rama del shell                      | `beta` a `develop`, `next` a `qa`, `latest` a `master`                           | `scripts/mfe/lib.mjs:6`                                                                                                |
| Cola de bumps por canal y paquete           | Grupo de concurrencia por rama destino y paquete                                 | `templates/github/workflows/mfe-bump.yml:35-37`; GitLab `templates/gitlab/mfe-bump.yml:9` (`resource_group` por canal) |
| Publicación con dist-tag                    | `publish-with-retry.mjs <canal>` con `--tag`                                     | `scripts/publish-with-retry.mjs:34-37`, `release.config.cjs:19`                                                        |

Nota de alcance: el mapeo de la sección de Docker de `templates/gitlab/.gitlab-ci.yml:166-172` (`master` a `latest`, `qa` a `next`, otro a `beta`) define **tags de imagen**, no dist-tags de npm. Es el mismo criterio de nombres, aplicado a otro artefacto.

Lo que el canal `latest` no hace: `auto-merge` nunca mergea en `master`, porque `planBump` lo cambia a `mr` (`scripts/mfe/lib.mjs:93`).
