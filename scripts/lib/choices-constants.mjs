// Catálogo de elecciones válidas (compartido por defaults, validación y artefactos).
export const PROVIDERS = ['local', 'guardian', 'keycloak', 'auth0', 'entra', 'google', 'oidc'];
export const PERMISSION_SOURCES = ['local', 'token', 'endpoint', 'mixed'];
export const PERMISSION_FORMATS = ['native', 'colon', 'dot', 'scope'];
/** Fuentes de permisos que vienen del IdP (se pueden traducir con `PERMISSIONS_MAP`). */
export const MAPPED_SOURCES = ['token', 'endpoint', 'mixed'];
/** Prefijo de módulo de `PERMISSIONS_MAP` (mismo patrón que valida el PermissionMapper de contracts). */
export const PERMISSION_MODULE = /^[a-z][a-z0-9-]*$/;
export const M2M_MODES = [
  'client-credentials',
  'token-exchange',
  'session-token',
  'mtls',
  'legacy-basic',
];
export const ACTOR_ALGS = ['EdDSA', 'ES256', 'HS256'];
export const CHANNELS = ['inbox', 'email', 'sms', 'push', 'fcm'];
export const DEPLOYS = ['k8s', 'allinone'];
export const LANGUAGES = ['es', 'en', 'pt'];
/** BFFs de negocio que admiten elegir `db` o `proxy` (auth-bff y content son servicios del ecosistema). */
export const BUSINESS_BFFS = ['admin-bff', 'crm-bff'];
/** Módulos que no pueden ser proxy: necesitan su base propia. */
export const DB_ONLY = new Set(['admin-bff']);
export const PROXY_MODULE = /^(?!auth-bff$)[a-z][a-z0-9]*-bff$/;
export const NO_ACTOR_ASSERTION = new Set(['session-token', 'token-exchange']);
export const OIDC_PROVIDERS = PROVIDERS.filter((p) => p !== 'local');

/** Piezas que pueden no existir todavía en el upstream: la elección se valida contra su existencia. */
export const PENDING_PIECES = {
  guardian: 'preset guardian de auth-bff',
  allinone: 'host allinone (packages/allinone)',
  crud: 'generador knx:crud (scripts/crud.mjs)',
  otel: 'TelemetryModule de bff-kit',
  proxy: 'ProxyModule de bff-kit',
};

/** ¿Lleva aserción firmada del actor? Por defecto sí, salvo con session-token/token-exchange (el token ya es del usuario). */
export function actorEnabled(m2m) {
  return m2m.actorAssertion?.enabled ?? !NO_ACTOR_ASSERTION.has(m2m.mode);
}
