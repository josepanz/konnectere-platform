---
status: aceptado
date: 2026-12-11
deciders: José Panza
---

# 0008. Stack y versiones

Versiones verificadas el 2026-12-11 (últimas estables, sin RC).

| Pieza                                 | Versión                                                  |
| ------------------------------------- | -------------------------------------------------------- |
| Node / pnpm                           | 24 (`.nvmrc`) / 12.29.0 (`packageManager`)               |
| TypeScript                            | 7.0.2 (compilador) y 6.0.3 (sólo para typescript-eslint) |
| ESLint / typescript-eslint            | 10.17.0 / 8.75.0                                         |
| Vitest / Zod                          | 5.1.2 / 4.6.7                                            |
| NestJS                                | 12.6.3 (peer del bff-kit), ioredis 6.1.1                 |
| React / React Router / Vite           | 19.3 / 8.5 / 8.4                                         |
| semantic-release                      | 26.0.2 (requiere Node >= 26.13)                          |
| Postgres / Redis / Keycloak (compose) | 18.7 / 8.6 / 26.8.2                                      |

## Resultado real de TypeScript 7

- `tsc` 7.0.2 (compilador nativo): **funciona** para `typecheck` y `build` (genera `.js`, `.d.ts` y sourcemaps) en
  `contracts` y `bff-kit`, incluyendo decoradores experimentales y `emitDecoratorMetadata` de NestJS.
- **typescript-eslint 8.75.0 no soporta TS 7**: al cargar con `typescript@7` aborta con
  `typescript-eslint does not support TS 7.0` (seguimiento en typescript-eslint#10940; su peer es `typescript >=4.8.4 <6.1.0`).
- Solución adoptada (ejecución side-by-side): `@josepanz/konnectere-eslint-config` declara `typescript@6.0.3` como
  **dependencia propia**, de modo que typescript-eslint resuelve la API de TS 6 mientras cada paquete compila con TS 7.
  `pnpm peers check` informa el peer de typescript-eslint como no satisfecho por TS 7 en ese paquete; es esperado.
  Se retira esta solución cuando typescript-eslint soporte TS >= 7.1.
- Vitest/Vite 8 transpilan con su propio toolchain y no dependen del paquete `typescript`.

## Otras decisiones de tooling

- Librerías con `tsc` (sin bundler): ESM `NodeNext`, imports con extensión `.js`.
- pnpm 12 ignora tokens con `${VAR}` en el `.npmrc` del proyecto (ver ADR 0006).
