# @josepanz/konnectere-eslint-config

ESLint flat config compartida (presets `base`, `react`, `nest`). Se consume como `@konnectere/eslint-config` (alias pnpm).

## Calidad (SOLID, KISS, DRY)

`base` incluye `eslint-plugin-sonarjs` (`configs.recommended`, compatible con ESLint 9/10) y límites de tamaño:

| Regla                          | Valor                            |
| ------------------------------ | -------------------------------- |
| `complexity`                   | 15                               |
| `sonarjs/cognitive-complexity` | 15 (default de recommended)      |
| `max-depth`                    | 4                                |
| `max-params`                   | 4                                |
| `max-lines-per-function`       | 80 (sin blancos ni comentarios)  |
| `max-lines`                    | 400 (sin blancos ni comentarios) |

- **`max-params` y Nest**: el preset `nest` exceptúa a los constructores (la inyección de dependencias los hace crecer sin que
  la firma sea un problema de diseño). Lo implementa con `no-restricted-syntax` porque `max-params` no distingue constructores.
- **Tests** (`*.test.*`, `*.spec.*`, `test/**`): sin `max-lines*` (un `describe` agrupa decenas de casos), sin
  `no-duplicate-string`, `no-hardcoded-passwords/secrets`, `assertions-in-tests` (helpers de supertest) ni reglas de protocolo/IP.

### Reglas de sonarjs en `warn` (no rompen el CI) y por qué

- `no-duplicate-string`, `todo-tag`, `no-commented-code`, `pseudo-random`: señal útil pero con muchos falsos positivos en
  literales de rutas, mensajes y datos de prueba.
- `no-nested-conditional`, `no-nested-template-literals`, `no-nested-assignment`, `concise-regex`, `regex-complexity`,
  `use-type-alias`, `public-static-readonly`, `void-use`, `no-globals-shadowing`: estilo; JSX con ternarios anidados es habitual.
- `no-clear-text-protocols`, `no-hardcoded-ip`, `no-os-command-from-path`, `sql-queries`: hotspots de seguridad que en los
  repos son `http://localhost`, `127.0.0.1`, scripts de build y consultas parametrizadas.
- `no-unused-vars` está **off**: duplica a `@typescript-eslint/no-unused-vars`, que respeta el prefijo `_`.

El resto de `recommended` queda en `error` (por ejemplo `super-linear-regex`, ReDoS real).
