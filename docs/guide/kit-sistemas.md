# Kit para sistemas nuevos

Cómo levantar un sistema propio (ej. `acme`) sobre el ecosistema sin tocar su código base.

## 1. Instanciar el template (`pnpm knx:new`)

```bash
pnpm knx:new --name acme --display "Acme Backoffice" --owner acme-org --scope @acme --dest ../acme \
  --modules shell,auth-bff,admin-bff,admin-web,content,content-web [--mode consume|fork] \
  [--registry npm.pkg.github.com] [--image-registry ghcr.io/acme-org] [--source <carpeta de los repos>] \
  [--tech-prefix acx] [--strict] [--force] [--no-git] [--dry-run]
```

- **consume** (default): copia y renombra los repos de aplicación. Siguen dependiendo de las librerías publicadas del
  upstream (`ui`, `auth-web`, `contracts`, `bff-kit` y las configs) por versión; Dependabot las actualiza. Las
  referencias a repos que no se copian (`platform`, `ui`, `auth-web`) pasan a `upstream-<x>` (clonarlos con ese nombre).
- **fork**: además copia y renombra `platform`, `ui` y `auth-web` para publicarlos bajo el scope nuevo.
- Se copia **sin historia git** (repo nuevo, ramas `master`/`qa`/`develop`, primer commit `chore: instancia desde …`), sin
  `.env`, artefactos, PDFs, `CHANGELOG` ni lockfile (`pnpm install` genera uno nuevo). Versión inicial `0.1.0`.
- Se renombran: repos y paquetes, imagen, k8s (namespaces, labels), nombres de DB, realm de dev, títulos y docs. En el shell
  se quitan los MFEs que no se eligieron (registry, `app.css`, `package.json`).
- Los prefijos técnicos (`knx_sid`, `__KNX_ENV__`, GUC `knx.*`, `data-knx-*`) se conservan; `--tech-prefix` los cambia y
  exige `--mode fork`.
- **Verificación final**: se busca el nombre y el owner originales en contenido y nombres de archivo; cualquier resto es un
  error con `archivo:línea` y no se escribe nada. En consume solo se permiten las dependencias declaradas del upstream
  (alias/paquetes de las librerías, identificadores exportados en código, `.npmrc`/`pnpm-workspace.yaml` y el bloque
  `upstream` de `platform.config.json`). `--strict` no permite nada.
- `--force` sobrescribe los archivos generados en un destino existente (idempotente). `--dry-run` calcula y verifica.

## Configuración de identidad (`platform.config.json`)

Cada repo instanciado lleva `platform.config.json` (o `konnectere.config.json`) en la raíz:

```json
{
  "name": "acme",
  "displayName": "Acme Backoffice",
  "scope": "@acme",
  "owner": "acme-org",
  "packagePrefix": "acme-",
  "aliasScope": "@acme",
  "registry": "npm.pkg.github.com",
  "imageRegistry": "ghcr.io/acme-org",
  "upstream": {
    "scope": "...",
    "owner": "...",
    "packagePrefix": "...",
    "aliasScope": "...",
    "version": "..."
  }
}
```

`mfe:add|remove|list|sync-channel`, `mfe-bump`, `mfe-notify`, `drift` y `channel-guard` leen este archivo en lugar de tener
el scope, el owner y el registry fijos; `sync-templates` renombra las plantillas con él. Sin archivo, los defaults son los del
ecosistema original. `pnpm mfe:add <id> --upstream` instala un MFE publicado por el upstream bajo el alias local.
`platform-verify.yml` solo se sincroniza en el ecosistema original.
