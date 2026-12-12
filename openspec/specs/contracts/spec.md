# Especificación: contrato de módulos (`@konnectere/contracts`)

## Requisitos

### Manifest

- Un MFE DEBE exportar un `KonnectereModule` con `id` (kebab-case), `displayName`, `version` (semver), `basePath`
  (comienza con `/`), `navigation` y `routes.private`.
- `defineModule()` DEBE lanzar un error de validación ante un manifest inválido fuera de producción.
- El modo Module Federation DEBE exponer `./module` con default export `KonnectereModule`.

### Permisos

- Un `Permission` DEBE tener formato `<modulo>:<recurso>.<accion>` o ser `platform:admin`.
- `hasPermission(granted, required, mode)` DEBE devolver `true` si `granted` contiene `platform:admin`.
- Con `mode = 'any'` basta un permiso requerido; con `'all'` DEBEN estar todos. Sin requeridos devuelve `true`.

### HTTP

- El `HttpClient` DEBE usar `baseUrl` `/api/<id>/v1`, enviar `credentials: include` y `X-Request-Id`.
- En métodos no seguros DEBE enviar `X-CSRF-Token` con el valor de la cookie `knx_csrf`.
- Una respuesta no 2xx DEBE lanzar `ProblemError` con un `ProblemDetails` (RFC 9457).

### Registro de remotes

- El registro DEBE ser `[{ id, url, enabled }]` con `id` único y `url` válida.

## Escenarios

- Dado un usuario con `crm:contacts.read`, cuando se evalúa `hasPermission(perms, ['crm:contacts.read','crm:contacts.write'], 'all')`, entonces es `false`.
- Dado un usuario con `platform:admin`, cuando se evalúa cualquier permiso, entonces es `true`.
