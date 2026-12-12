---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0006. Scope npm @josepanz y alias @konnectere

## Contexto y problema

Los paquetes son **privados** y viven en GitHub Packages del usuario (no se publican en npm público). GitHub Packages
exige que el scope npm sea igual al owner del repositorio (`josepanz`), pero el código debe importar un nombre propio
de la plataforma (`@konnectere/*`) sin acoplarse a ese scope.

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

- El código no depende del scope real de publicación; migrar a otra cuenta u org sólo cambia los alias.
- Konnectere **no es una librería npm pública**: sin token con `read:packages` no se puede instalar.
- Los paquetes son privados: todo consumo requiere token.
