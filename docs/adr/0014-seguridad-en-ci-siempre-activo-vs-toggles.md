---
status: aceptado
date: 2026-12-12
deciders: José Panza
---

# 0014. Seguridad en CI: siempre activo vs. toggles por visibilidad

## Contexto

Los repos del ecosistema pueden ser públicos o privados. Varias capacidades de seguridad de GitHub (code scanning con CodeQL,
dependency review, subida de SARIF) son gratuitas sólo en repos públicos; en privados exigen GitHub Advanced Security. Otras
herramientas (gitleaks, Trivy, jscpd) corren en el runner y cuestan lo mismo en ambos casos. Hacía falta una única plantilla que
no se rompa al cambiar la visibilidad de un repo.

## Decisión

Un workflow reutilizable `security.yml` (plantilla `templates/github/workflows/security.yml`) que cada `ci.yml` invoca como el job
`security`. Dos grupos:

**Siempre activo** (falla el CI ante hallazgos, gratis en cualquier visibilidad):

- **gitleaks** `8.30.1`: historial completo en `push`, rango `base..head` en PRs. Binario oficial descargado en el runner con
  sha256 fijado en el workflow (no usa `gitleaks-action`, que pide licencia). Config: `.gitleaks.toml` con allowlist mínima de las
  claves DEV ONLY documentadas (hashes de `SERVICE_API_KEYS` en `.env.template`, `docker-compose` y `smoke.env`, y los valores con
  prefijo `dev-only`/`DevOnly` del realm y del compose local).
- **Trivy** (`aquasecurity/trivy-action` `v0.36.0`): `fs` con vulnerabilidades del lockfile, misconfig (Dockerfile, k8s, compose) y
  secretos, `--severity HIGH,CRITICAL --ignore-unfixed --exit-code 1`. En `docker.yml`, `image` sobre la imagen construida localmente
  (`load: true`) **antes** del push: si hay hallazgos no se publica nada. Excepciones en `.trivyignore` (vacío, con instrucciones de uso).
- **jscpd** `5.4.3`: duplicación en `src/` con umbral 5 % (`.jscpd.json`, ignora tests y código generado).
- **Calidad (SOLID, KISS, DRY)** en `@konnectere/eslint-config`: `eslint-plugin-sonarjs` (recommended) más `complexity` 15, `max-depth` 4,
  `max-params` 4 (los constructores de Nest quedan exceptuados por la DI), `max-lines-per-function` 80 y `max-lines` 400.

**Toggles** (gratis sólo en públicos): cada job corre si `github.event.repository.private == false` **o** si la variable del repo vale `'true'`.

**Costo y activación por visibilidad**

| Herramienta                                    | Público                                          | Privado                                            | Toggle (variable del repo)                                     |
| ---------------------------------------------- | ------------------------------------------------ | -------------------------------------------------- | -------------------------------------------------------------- |
| gitleaks                                       | gratis, on                                       | gratis, on                                         | — (siempre)                                                    |
| Trivy fs / image                               | gratis, on                                       | gratis, on                                         | — (siempre)                                                    |
| jscpd, ESLint (sonarjs, límites)               | gratis, on                                       | gratis, on                                         | — (siempre)                                                    |
| CodeQL (`javascript-typescript`, `actions`)    | gratis, on                                       | requiere GitHub Advanced Security; off por defecto | `SECURITY_CODEQL`                                              |
| dependency-review (PRs, falla en high)         | gratis, on                                       | requiere GitHub Advanced Security; off por defecto | `SECURITY_DEPENDENCY_REVIEW`                                   |
| Subida SARIF (Trivy, gitleaks) a code scanning | gratis, on                                       | requiere GitHub Advanced Security; off por defecto | `SECURITY_SARIF_UPLOAD`                                        |
| SonarCloud                                     | gratis (plan público)                            | de pago; off                                       | `SECURITY_SONAR` + secret `SONAR_TOKEN` + variable `SONAR_ORG` |
| Secret scanning nativo + push protection       | gratis, lo activa `enable-security-features.mjs` | requiere GHAS; el script no lo toca                | —                                                              |

Encender un toggle en un repo privado con GHAS (o apagarlo en uno público):

```bash
gh variable set SECURITY_CODEQL --body true -R josepanz/<repo>
gh variable set SECURITY_DEPENDENCY_REVIEW --body true -R josepanz/<repo>
gh variable set SECURITY_SARIF_UPLOAD --body true -R josepanz/<repo>
gh variable set SECURITY_SONAR --body true -R josepanz/<repo>
gh variable set SONAR_ORG --body <organizacion> -R josepanz/<repo>
printf '%s' "<token>" | gh secret set SONAR_TOKEN -R josepanz/<repo>
```

La subida SARIF sólo se condiciona: el escaneo de gitleaks y Trivy corre siempre y falla igual. Los secrets no pueden usarse en `if:`:
SonarCloud los mapea a `env` y un paso decide; si falta `SONAR_TOKEN`, `SONAR_ORG` o `sonar-project.properties` el job se omite
con un aviso en el summary. `sonar-project.properties` es una plantilla (`sonar.organization=${SONAR_ORG}`, `projectKey` derivado
del repo) que el job renderiza con `envsubst`.

Cada job declara `permissions` mínimas (`security-events: write` sólo donde se sube SARIF o se ejecuta CodeQL).

**GitLab** (`templates/gitlab/.gitlab-ci.yml`): stage `security` con gitleaks (imagen oficial), `trivy:fs` y `jscpd`; `trivy:image` sobre
la imagen publicada (bloquea el deploy, que depende de él); SAST de GitLab con `SECURITY_SAST=true` (o proyecto público) y `sonarcloud`
con `SECURITY_SONAR=true`.

**Parches del SO y caché de capas:** los Dockerfile (`Dockerfile.web`, `Dockerfile.bff`) ejecutan `apk upgrade` justo después de un
`ARG OS_PATCH_EPOCH`, que el CI llena con la fecha UTC (`date -u +%Y%m%d`, build-arg en `docker.yml` y `.gitlab-ci.yml`). Sin él, la caché
de buildx (`type=gha`) reutiliza la capa vieja y el gate de Trivy image falla con CVE ya corregidos en Alpine. Con él, esa capa se
invalida una vez al día y las capas de dependencias y build siguen cacheadas.

## Consecuencias

- Cambiar la visibilidad de un repo no requiere tocar el CI: los toggles siguen a `private`.
- Los hallazgos de gitleaks/Trivy bloquean el merge en cualquier visibilidad; las excepciones son explícitas (`.gitleaks.toml`,
  `.trivyignore`) y viajan en el repo.
- Los pins (acciones, `GITLEAKS_VERSION` + sha256, imágenes) se actualizan a mano o con Dependabot (acciones).
- Las reglas de lint nuevas pueden requerir refactors en los repos existentes; las reglas ruidosas de sonarjs quedan en `warn`
  (justificación en el README de `@josepanz/konnectere-eslint-config`).
