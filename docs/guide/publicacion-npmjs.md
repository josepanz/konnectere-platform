# Publicación en npmjs

Los paquetes de konnectere se publican en GitHub Packages y, además, en [npmjs](https://www.npmjs.com/) con el mismo nombre
(`@josepanz/konnectere-*`), la misma versión y el mismo dist-tag. Desde npmjs se instalan sin token ni `.npmrc`.

## Solo el kit, nunca los módulos de una solución

npmjs es para los paquetes del kit (`@josepanz/konnectere-*`). Lo que una solución genera a partir de konnectere (sus MFE,
BFFs o librerías, p. ej. los de un backoffice) se adapta para esa solución y se publica solo en GitHub Packages, privado
para su equipo. Dos capas lo garantizan:

- las plantillas que copian `knx:new` y `sync-templates` no traen nada de npmjs: el paso del release y el workflow manual
  viven solo en los repos del kit, marcados con `konnectere:keep`;
- `publish-with-retry.mjs` rechaza publicar en npmjs cualquier paquete cuyo nombre no sea `@josepanz/konnectere-*`, aunque
  el repo tenga `NPM_TOKEN` y `PUBLISH_NPMJS=true`.

Los paquetes de una solución nacen privados: su `publishConfig` apunta a GitHub Packages con `access: restricted` y GitHub
les hereda la visibilidad del repo.

## Qué se publica

| Repo                                                 | Paquetes                                                                                                           |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| konnectere-platform                                  | `allinone`, `bff-kit`, `commitlint-config`, `contracts`, `e2e-kit`, `eslint-config`, `prettier-config`, `tsconfig` |
| konnectere-ui                                        | `ui`                                                                                                               |
| konnectere-auth-web, admin-web, crm-web, content-web | el MFE de cada repo                                                                                                |

Canales: `master` → `latest`, `qa` → `next`, `develop` → `beta` (los mismos de GitHub Packages).

## Cómo funciona

`scripts/publish-with-retry.mjs` publica primero en GitHub Packages y después, si `PUBLISH_NPMJS=true` y hay `NPM_TOKEN`, en
npmjs:

- saltea las versiones que ya están en npmjs (se puede correr las veces que haga falta);
- reescribe `publishConfig` del `package.json` solo mientras publica (registro de npmjs, también para el scope, y acceso
  público) y lo restaura al terminar: el `.npmrc` mapea `@josepanz` a GitHub Packages y ese mapeo gana sobre `--registry`;
- el token viaja solo por el entorno del proceso que publica, nunca a disco.

## Configuración de cada repo

| Qué                      | Dónde                          | Valor                                                                    |
| ------------------------ | ------------------------------ | ------------------------------------------------------------------------ |
| Secreto `NPM_TOKEN`      | Settings → Secrets → Actions   | Token granular de npmjs, lectura y escritura sobre el scope, bypass 2FA. |
| Variable `PUBLISH_NPMJS` | Settings → Variables → Actions | `true` para publicar en cada release; sin ella solo GitHub Packages.     |

El workflow manual **Publicar en npmjs** (`publish-npmjs.yml`) sube las versiones del ref elegido que falten: sirve para la
primera publicación o para recuperar una que falló.

## Consumir desde npmjs

```jsonc
// package.json: el alias no cambia, solo el registro del que sale
"@konnectere/bff-kit": "npm:@josepanz/konnectere-bff-kit@^1.16.0"
```

Sin `@josepanz:registry=...` en `.npmrc`, pnpm resuelve el paquete en npmjs. Pasar un proyecto de GitHub Packages a npmjs es
borrar esa línea (y el token del registro en CI) y correr `pnpm install` para actualizar el lock.
