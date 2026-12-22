# Pantallas CRUD desde OpenAPI (`pnpm knx:crud`)

Genera, desde el OpenAPI 3.0/3.1 de una API existente (lo que exporta `@nestjs/swagger`, JSON o YAML, archivo o URL), las
pantallas de administración de cada recurso en un MFE web y, si se pide, las rutas del [BFF proxy](bff-proxy.md) que las sirve.

```bash
pnpm knx:crud --openapi <archivo|url> --module <id> --resources <a,b|all> --out <repo web> \
  [--proxy [<repo proxy-bff>|<proxy-routes.yaml>]] [--lang es,en] [--base-path /<module>] [--upstream-prefix /api] \
  [--check] [--dry-run] [--force]
```

Ejemplo con el fixture del repo (`scripts/fixtures/crud/acme-openapi.yaml`):

```bash
pnpm knx:crud --openapi scripts/fixtures/crud/acme-openapi.yaml --module acme --resources orders,customers \
  --out ../acme-orders-web --proxy ../acme-orders-bff
# knx:crud: 2 recursos (customers, orders) → ../acme-orders-web/src/generated
#   40 archivos escritos, 0 overrides conservados, 0 obsoletos borrados
#   rutas del BFF proxy: ../acme-orders-bff/proxy-routes.yaml
```

| Opción              | Qué hace                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--module`          | Id del módulo: permisos `<module>:<recurso>.<acción>`, BFF `/api/<module>/v1`, catálogo i18n `<module>-crud`                                                           |
| `--resources`       | Ids de recurso (último segmento del path de colección, en kebab: `/orders` → `orders`) o `all`                                                                         |
| `--proxy`           | Sin valor: `src/generated/proxy-routes.yaml` en el web (para copiar). Con un directorio o archivo: actualiza el `proxy-routes.yaml` del BFF                            |
| `--lang`            | Idiomas del catálogo (`es`, `en`, `pt`); el primero es el default                                                                                                      |
| `--base-path`       | Prefijo de rutas del MFE en el shell (default `/<module>`)                                                                                                             |
| `--upstream-prefix` | Prefijo del path en el upstream (default: el path de `servers[0].url`, p. ej. `/api`). `PROXY_UPSTREAM_URL` del BFF queda solo con el origen                           |
| `--check`           | No escribe: sale con `1` si lo generado difiere de lo que hay en disco (desactualizado, falta o sobra). Sin `--openapi` usa `src/generated/crud.config.json` (para CI) |
| `--force`           | Reemplaza archivos de `src/generated/` que no tienen la cabecera `knx:generated` (por defecto se niega)                                                                |

## 1. Qué detecta en el OpenAPI

- **Recursos**: un path de colección sin parámetros (`/orders`) y su path de ítem (`/orders/{id}`). Los anidados
  (`/customers/{id}/addresses`) no se generan (se agregan a mano). Operaciones: `GET` colección = listado, `POST` = alta,
  `GET` ítem = detalle, `PATCH` (o `PUT`) = edición, `DELETE` = baja. Lo que falta no se ofrece en la UI ni en el proxy.
- **Listado**: paginación `page`/`size` (base 0 si `minimum: 0`), `offset`/`limit`, `cursor`/`limit` o ninguna (el upstream
  devuelve todo y se pagina en el navegador); orden `sort` (`-campo`, `campo,desc` según el enum) o `sortBy` + `order`; búsqueda
  `q|search|query|term`; el resto de query params escalares son filtros (enum/booleano → select, otros → texto). La respuesta
  puede ser un array o un objeto con `items|data|content|results` y `total|totalElements|totalCount` o `nextCursor`.
- **Schemas**: `$ref` locales, `allOf` (une propiedades y requeridos), `oneOf`/`anyOf` con `null`, tipos 3.1 (`[string, 'null']`) y
  `nullable` 3.0; `readOnly` fuera de los formularios y del `bodyAllowlist`, `writeOnly` fuera del detalle y la tabla. Formatos
  `date`, `date-time`, `email`, `uri`, `uuid`, `password`; números con `minimum`/`maximum`; textos con `minLength`/`maxLength`/`pattern`;
  enums → select; arrays de enums → casillas; arrays de escalares → un valor por línea; objetos anidados → `fieldset`; lo demás
  (arrays de objetos, recursivos) → JSON validado.
- **Id**: el path param del ítem; su tipo va al proxy (`format: uuid` → `uuid`, `integer` → `int`, `pattern` → `{ pattern }`, si
  no `slug`).

## 2. Qué genera en el MFE (`src/generated/`)

```
src/generated/
  _kit/                 runtime compartido (cliente, listado, formulario, detalle, borrado, i18n, mocks de prueba)
  <recurso>/types.ts    interfaces TS (entidad, alta, edición) y alias de enums
  <recurso>/resource.ts descriptor (campos, paginación, permisos), cliente tipado y schemas zod (create/update<Tipo>Schema)
  <recurso>/*-page.tsx  pantallas: lista, detalle, alta, edición (carga diferida)
  <recurso>/routes.tsx  rutas relativas al basePath con RequireAuth + RequirePermission
  <recurso>/mocks.ts    handlers MSW sobre una base en memoria (mismo contrato que el proxy)
  <recurso>/<recurso>.test.tsx   tests básicos: listado, permisos que ocultan acciones, requeridos, detalle, borrado
  <recurso>/<recurso>.overrides.tsx   personalización (del proyecto: nunca se pisa)
  messages.ts           catálogo i18n (es/en/...) + overrides
  index.ts              generatedRoutes, generatedNavigation(locale), GENERATED_PERMISSIONS, initGenerated(ctx)
  crud.config.json      opciones usadas (las relee --check)
```

Pantallas con `@konnectere/ui`: `DataTable` en modo servidor (orden, búsqueda, filtros, paginación), `PageHeader`, formulario con
`react-hook-form` + zod (validación derivada del schema; un objeto anidado opcional vacío no exige sus campos), `ConfirmDialog` para
borrar, estados vacío/error/403/404. Las acciones se ocultan con `usePermission`; el BFF y el core igual vuelven a autorizar.

**Permisos**: `<module>:<recurso>.read|create|update|delete` (acciones separadas para poder dar alta sin baja). Hay que darlos de
alta en el IdP/roles; con [`PermissionMapper`](kit-sistemas.md#permisos-de-otros-sistemas-permissionmapper) se traducen los de
otro formato.

**Integración en el manifest** (una vez):

```tsx
import {
  GENERATED_PERMISSIONS,
  generatedNavigation,
  generatedRoutes,
  initGenerated,
} from './generated';

export const acmeModule = defineModule({
  id: 'acme',
  basePath: '/acme',
  permissions: [...PERMISOS_PROPIOS, ...GENERATED_PERMISSIONS],
  navigation: [{ id: 'acme', label: 'Acme', path: '/acme', children: generatedNavigation('es') }],
  routes: { private: [...rutasPropias, ...generatedRoutes] },
  init(ctx) {
    initGenerated(ctx); // cliente HTTP del shell (si es /api/acme/v1) e idioma
  },
  // ...
});
```

Dependencias del MFE (las de cualquier MFE del ecosistema): `@konnectere/ui`, `@konnectere/contracts`, `@konnectere/auth-web`,
`@tanstack/react-query`, `@tanstack/react-table`, `react-router`, `react-hook-form`, `zod`, `@hookform/resolvers`; para los tests
`vitest`, `@testing-library/react`, `@testing-library/user-event`, `msw` y el `vitest.setup.ts` habitual (jsdom, `ResizeObserver`,
`matchMedia`, fetch con URL relativa).

## 3. Personalizar sin perder la regeneración

Todo lo de `src/generated/` lleva la cabecera `// knx:generated — no editar`. Lo propio va en `<recurso>.overrides.tsx`, que el
generador crea una vez y nunca pisa:

```tsx
import { Badge } from '@konnectere/ui';
import type { ResourceOverrides } from '../_kit/descriptor';
import type { Order } from './types';

export const overrides: ResourceOverrides<Order> = {
  columns: ['number', 'status', 'createdAt'], // columnas y orden
  hiddenFields: ['lines'], // fuera del formulario y del detalle
  messages: { es: { 'orders.title': 'Pedidos', 'orders.fields.note': 'Observación' } },
  cells: { status: (row) => <Badge>{row.status}</Badge> },
  fields: { note: MiEditorDeNotas }, // props: CustomFieldProps (name, label, value, onChange, onBlur)
  detailFooter: ({ record }) => <Historial id={record.id} />,
};
```

Los textos del OpenAPI (`title`, `description`) o el nombre humanizado se repiten en cada idioma; se traducen en `messages`. Si
se regenera con otro OpenAPI, los archivos con cabecera que ya no corresponden se borran (y `--check` los informa como "sobra").

## 4. Rutas del BFF proxy (`--proxy`)

Una ruta por operación dentro de un bloque administrado (`# knx:generated:begin <module>` … `end`), deny-by-default:

```yaml
routes:
  # knx:generated:begin acme — no editar: pnpm knx:crud --proxy (lo escrito fuera del bloque gana)
  - method: GET
    path: /orders
    upstreamPath: /api/orders
    permission: 'acme:orders.read'
    scope: 'orders:read'
    query: [page, size, sort, q, status, customerId]
  - method: PATCH
    path: '/orders/:id'
    upstreamPath: '/api/orders/:id'
    params:
      id: uuid
    permission: 'acme:orders.update'
    scope: 'orders:write'
    bodyAllowlist: [status, deliveryDate, note]
    auditFields: [status]
  # knx:generated:end acme
```

- `permission` por acción; `scope` M2M sugerido por recurso (`<recurso>:read|write`), ajustable en el IdP.
- `params` con el tipo del path param (IDOR: se valida antes de reenviar); `query` = los query params declarados.
- `bodyAllowlist` = propiedades no `readOnly` del schema del cuerpo (BOPLA, `bodyMode: reject` por defecto). Toda mutación lo
  lleva (bff-kit lo exige al arrancar): sin schema de cuerpo en el OpenAPI se genera `bodyAllowlist: []` con un comentario, y los
  campos se declaran a mano fuera del bloque.
- `auditFields` = campos enum del cuerpo (sin datos personales); el resto nunca va a `PROXY_MUTATION`.
- Las rutas escritas a mano fuera del bloque se conservan y **ganan**: si ya existe el mismo método y forma de path, el bloque
  la omite con un comentario. Volver a correr el comando reemplaza solo el bloque del módulo (idempotente).

El test `scripts/crud.test.mjs` compila el archivo generado con `parseRoutes`/`compileRoutes`/`matchRoute` reales de
`@konnectere/bff-kit` (y compara el subconjunto YAML con un parser YAML completo).

## 5. CI

```yaml
- run: pnpm knx:crud --check --out . # en el repo web; con el OpenAPI accesible desde CI
```

Si cambió el OpenAPI o la versión del generador, falla listando `desactualizado:`/`falta:`/`sobra:`. Se corrige corriendo
`pnpm knx:crud` (sin `--check`) y commiteando. `src/generated/` se formatea con la configuración de Prettier del ecosistema, así
que lint-staged no lo cambia.

## 6. Límites conocidos

- Solo `$ref` locales (`#/components/...`); un OpenAPI con referencias externas se empaqueta antes (p. ej. `redocly bundle`).
- Recursos anidados, acciones que no son CRUD (`POST /orders/{id}/cancel`) y subidas de archivos se agregan a mano (ruta propia
  del MFE y ruta del proxy fuera del bloque).
- Con `PUT` y `PATCH` a la vez se usa `PATCH`. El `bodyAllowlist` es de primer nivel (como el del proxy).
- Los valores de ejemplo de los mocks no respetan `pattern`: los tests generados no editan registros con patrón.
