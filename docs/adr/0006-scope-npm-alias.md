---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0006. Scope npm @josepanz y alias @konnectere

## Contexto y problema

La organización `konnectere` de GitHub pertenece a otra persona. GitHub Packages exige que el scope npm sea
igual al owner del repositorio.

## Decisión

- Los paquetes se **publican** como `@josepanz/konnectere-<nombre>` en `https://npm.pkg.github.com`
  (`publishConfig.registry`).
- Los consumidores los instalan con **alias pnpm** para importar `@konnectere/<nombre>`:

  ```json
  "@konnectere/contracts": "npm:@josepanz/konnectere-contracts@^1.0.0"
  ```

- `.npmrc` del repo consumidor: `@josepanz:registry=https://npm.pkg.github.com`.
- Autenticación: pnpm 12 **ignora** credenciales con variables de entorno en `.npmrc` del proyecto. En CI se usa
  `actions/setup-node` con `registry-url` y `scope` (escribe un `.npmrc` de usuario con `NODE_AUTH_TOKEN`); en local,
  poner `//npm.pkg.github.com/:_authToken=<TOKEN>` en `~/.npmrc` (token con `read:packages`).
- Para que otros repos privados lean los paquetes con `GITHUB_TOKEN`, cada paquete debe tener habilitado
  _Manage Actions access_ (Package settings), o bien usarse el secret `PACKAGES_TOKEN` (PAT con `read:packages`).

## Consecuencias

- El código no depende del scope real; migrar a otra org sólo cambia los alias.
- Los paquetes son privados: todo consumo requiere token.
