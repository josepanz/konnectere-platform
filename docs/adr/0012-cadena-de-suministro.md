---
status: aceptado
date: 2026-12-12
deciders: José Panza
---

# 0012. Cadena de suministro: audit, Dependabot y overrides

## Decisión

- **Audit en CI**: `pnpm audit --audit-level=high --prod=false` antes del build en todas las plantillas (GitHub y GitLab) y
  en el CI de este repo. Falla ante altas y críticas, también en devDependencies (corren en CI y en el build).
- **Overrides**: una transitiva vulnerable con fix se fuerza en `pnpm-workspace.yaml` (`overrides`). Caso actual:
  `effect: '>=3.22.1 <4'` en los BFFs (GHSA-7589-6fvf-x4pw, transitiva de prisma 7.10.1); se quita cuando prisma la incluya.
- **Advisory sin fix**: se ignora explícitamente con `auditConfig.ignoreGhsas` y comentario de justificación y fecha de
  revisión (ver `templates/docs/SECURITY.md`); nunca en silencio.
- **Dependabot**: npm, github-actions y docker (bff/web) semanal hacia `develop`, grupos minor/patch, pocos PRs abiertos.
  Se ignoran `@josepanz/*` y `@konnectere/*`: los paquetes propios siguen su propio release y los MFEs llegan por ADR 0011.
- **Auto-merge de Dependabot** sólo para `version-update:semver-patch|minor`, con `dependabot/fetch-metadata`. Como el
  auto-merge nativo no existe en repos privados del plan Free, el workflow espera los checks consultándolos con `gh` y
  mergea con merge commit. Los major nunca se mergean solos. Un merge hecho con `GITHUB_TOKEN` no dispara el release de la
  rama: para eso se define `AUTOMERGE_TOKEN`.
- **Repos en sólo merge commit** y alertas/security fixes habilitados con `scripts/enable-security-features.mjs`.
- **Rulesets** de rama preparados en `templates/github/rulesets/` y aplicables con `scripts/apply-rulesets.mjs` cuando el plan
  lo permita (el plan Free los rechaza en repos privados).

## Consecuencias

El CI puede fallar por un advisory nuevo sin que cambie el código: se resuelve con override o ignore justificado.
