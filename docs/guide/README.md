# Guía técnica de konnectere-platform

Índice de la documentación de los paquetes compartidos y de los scripts de tooling del repo.
Los paquetes se publican como `@josepanz/konnectere-*` y se consumen con el alias `@konnectere/*`.

## Paquetes compartidos

| Archivo                                                    | Contenido                                                                                                                                     |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [referencia-paquetes.md](referencia-paquetes.md)           | Exports y opciones de `eslint-config`, `tsconfig`, `prettier-config`, `commitlint-config`, `contracts` y `bff-kit`, con ejemplos verificados. |
| [implementacion-paquetes.md](implementacion-paquetes.md)   | Paso a paso desde cero: `.npmrc` de GitHub Packages, alias `@konnectere/*` y extensión de cada preset.                                        |
| [troubleshooting-paquetes.md](troubleshooting-paquetes.md) | Errores reales que lanzan o manejan los paquetes, con causa y solución.                                                                       |

## Scripts de tooling

| Archivo                                                  | Contenido                                                                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [referencia-scripts.md](referencia-scripts.md)           | Cada script y subcomando de la CLI `mfe`: flags, variables de entorno (solo nombres), códigos de salida y limitaciones conocidas.                             |
| [implementacion-scripts.md](implementacion-scripts.md)   | Uso paso a paso de `sync-templates`, `mfe notify`/`bump`, `apply-rulesets`, `enable-security-features`, `check-bundle-size` y `publish-with-retry`.           |
| [flujos-scripts.md](flujos-scripts.md)                   | Diagramas mermaid: sincronización de plantillas, `mfe-notify` -> `mfe-bump` con las keywords de commit, y canales `develop`=beta, `qa`=next, `master`=latest. |
| [troubleshooting-scripts.md](troubleshooting-scripts.md) | Errores reales de los scripts y su resolución.                                                                                                                |
| [kit-sistemas.md](kit-sistemas.md)                       | Kit para sistemas nuevos: `knx:new` (wizard), `knx:config`, `platform.config.json`, `knx:brand`, PermissionMapper.                                            |
| [cookies-y-csrf.md](cookies-y-csrf.md)                   | Cookies de sesión y CSRF: `COOKIE_PREFIX`, API de bff-kit y contracts, y el contrato que adoptan auth-bff, shell, MFE y BFFs.                                 |
| [publicacion-npmjs.md](publicacion-npmjs.md)             | Publicación en npmjs además de GitHub Packages: `PUBLISH_NPMJS`, `NPM_TOKEN`, workflow manual y cómo consumir sin token.                                      |
| [bff-proxy.md](bff-proxy.md)                             | BFF proxy a una API existente: rutas, modos M2M, aserción firmada del actor, verificador para el core, checklist OWASP.                                       |
| [crud.md](crud.md)                                       | Generador `knx:crud`: pantallas CRUD del MFE y rutas del BFF proxy desde un OpenAPI, overrides y `--check` para CI.                                           |
| [allinone.md](allinone.md)                               | Todo en un proceso: `@konnectere/allinone` monta varios BFF y el shell en un puerto; imagen, compose y k8s de ejemplo.                                        |
| [e2e-kit.md](e2e-kit.md)                                 | Kit de e2e con Playwright: config, fixtures de sesión sin IdP, page object del shell, mocks, a11y; cómo adoptarlo.                                            |
| [sistema-nuevo-en-un-dia.md](sistema-nuevo-en-un-dia.md) | Recorrido por horas con `acme`: wizard, marca, login, BFF proxy, CRUD, verificador M2M, local, allinone, e2e, CI, `knx:config` y checklist OWASP.             |
| [observabilidad.md](observabilidad.md)                   | OpenTelemetry opcional (`TelemetryModule` de bff-kit), perfil `observability` de compose, contrato `traceparent` del navegador.                               |

## Convenciones de la guía

- Todo el contenido se extrae del código real. Cada entrada indica su fuente (ruta relativa al repo).
- Lo que no se pudo confirmar en el código aparece en la sección "Limitaciones conocidas" del archivo correspondiente.
- Los comandos usan `pnpm`. Los hosts de ejemplo son `example.com` y `localhost`.
- Los tokens se nombran por variable de entorno; nunca se documentan sus valores.
