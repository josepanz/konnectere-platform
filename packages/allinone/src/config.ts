/**
 * Configuración del host allinone desde variables de entorno.
 *
 * - `ALLINONE_MODULES=auth,admin,crm,content`: módulos a montar (en ese orden; se cierran al revés).
 * - Variables de un módulo: prefijo `<MOD>__` (p. ej. `CRM__DATABASE_URL`); el módulo las recibe sin el prefijo.
 * - Variables compartidas: el resto del entorno, salvo las que nunca se comparten (`DATABASE_URL`, `PORT`, ...).
 */
export type Env = Record<string, string | undefined>;

export type EnvMode = 'inherit' | 'strict';

export interface ModuleSpec {
  /** Id del módulo (`crm`). */
  id: string;
  /** Prefijo global de rutas sin barras extremas (`api/crm/v1`). */
  prefix: string;
  /** Paquete (`konnectere-crm-bff`) o ruta a la carpeta del BFF compilado (`./modules/crm`). */
  source: string;
  /** `true` si vino de `<MOD>__PACKAGE`; si no, primero se busca `<modulesDir>/<id>`. */
  explicitSource: boolean;
  /** Entorno aislado del módulo. */
  env: Env;
}

export interface ShellConfig {
  /** Carpeta del build estático del shell. */
  dir: string;
  /** Variables `SHELL__*` sin el prefijo (para `config/env.js`, `remotes.json` y CSP). */
  env: Env;
}

export interface AllInOneConfig {
  modules: ModuleSpec[];
  /** Carpeta con un BFF compilado por módulo (`<dir>/<id>/package.json`); default `modules`. */
  modulesDir: string;
  port: number;
  host: string;
  shell?: ShellConfig | undefined;
  /** URL de Redis para un cliente compartido entre módulos, o `undefined`. */
  sharedRedisUrl?: string | undefined;
  shutdownTimeoutMs: number;
  healthTimeoutMs: number;
}

const MODULE_ID = /^[a-z][a-z0-9]*$/;
const PREFIX = /^[a-z0-9][a-z0-9._~-]*(?:\/[a-z0-9._~-]+)*$/i;
const SCOPED = /^([A-Z][A-Z0-9]*)__(.+)$/;
const RESERVED_PREFIXES = ['health', 'config', 'assets'];

/** Nunca se heredan del entorno compartido: cada módulo define los suyos con `<MOD>__`. */
export const PER_MODULE_KEYS = [
  'DATABASE_URL',
  'DIRECT_URL',
  'SHADOW_DATABASE_URL',
  'PORT',
  'HOST',
  'SERVICE_API_KEYS',
  'OTEL_SERVICE_NAME',
];

/** En modo `strict` solo se heredan estas (más los prefijos de abajo y `ALLINONE_SHARED_ENV`). */
export const STRICT_SHARED_KEYS = [
  'NODE_ENV',
  'TZ',
  'LOG_LEVEL',
  'REDIS_URL',
  'TRUST_PROXY',
  'COOKIE_PREFIX',
  'COOKIE_SECURE',
  'COOKIE_DOMAIN',
  'ALLOWED_ORIGINS',
  'APP_BASE_URL',
  'CSRF_ALLOW_SAME_SITE',
  'PATH',
  'HOME',
];
export const STRICT_SHARED_PREFIXES = ['SESSION_', 'OTEL_'];

const TRUE = new Set(['1', 'true', 'yes', 'on']);
const FALSE = new Set(['0', 'false', 'no', 'off']);

function list(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function positiveInt(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} inválido: ${raw}`);
  return value;
}

function normalizePrefix(raw: string): string {
  let prefix = raw.trim();
  while (prefix.startsWith('/')) prefix = prefix.slice(1);
  while (prefix.endsWith('/')) prefix = prefix.slice(0, -1);
  return prefix;
}

/** Variables `<SCOPE>__*` de `env`, sin el prefijo. */
export function scopedEnv(env: Env, scope: string): Env {
  const out: Env = {};
  const head = `${scope.toUpperCase()}__`;
  for (const [key, value] of Object.entries(env))
    if (key.startsWith(head) && key.length > head.length) out[key.slice(head.length)] = value;
  return out;
}

/** Entorno aislado de un módulo: lo compartido (según `mode`) + sus `<MOD>__*` sin prefijo. */
export function moduleEnv(env: Env, id: string, mode: EnvMode = 'inherit'): Env {
  const extra = new Set(list(env.ALLINONE_SHARED_ENV));
  const shared: Env = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith('ALLINONE_') || SCOPED.test(key) || PER_MODULE_KEYS.includes(key)) continue;
    const allowed =
      mode === 'inherit' ||
      STRICT_SHARED_KEYS.includes(key) ||
      STRICT_SHARED_PREFIXES.some((p) => key.startsWith(p)) ||
      extra.has(key);
    if (allowed) shared[key] = value;
  }
  return { ...shared, ...scopedEnv(env, id) };
}

/**
 * Variables del shell (`SHELL__*` sin prefijo). `COOKIE_PREFIX` compartido se publica también en `config/env.js` si no hay
 * `SHELL__COOKIE_PREFIX`: el cliente HTTP de los MFE lee de ahí el nombre de la cookie CSRF.
 */
export function shellEnv(env: Env): Env {
  const own = scopedEnv(env, 'shell');
  return own.COOKIE_PREFIX === undefined && env.COOKIE_PREFIX
    ? { ...own, COOKIE_PREFIX: env.COOKIE_PREFIX }
    : own;
}

/** Paquete por defecto de un módulo: `<prefijo><id>-bff` (content no lleva `-bff`). */
export function defaultPackage(id: string, packagePrefix: string): string {
  return id === 'content' ? `${packagePrefix}content` : `${packagePrefix}${id}-bff`;
}

function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function modulePrefix(env: Env, id: string): string {
  const key = `${id.toUpperCase()}__PREFIX`;
  const prefix = normalizePrefix(env[key] ?? `api/${id}/v1`);
  const segments = prefix.split('/');
  if (!PREFIX.test(prefix) || segments.some((s) => s === '.' || s === '..'))
    throw new Error(`${key} inválido: ${prefix}`);
  if (RESERVED_PREFIXES.includes(segments[0] ?? ''))
    throw new Error(`${key} no puede empezar con ${segments[0]}`);
  return prefix;
}

function parseModule(
  env: Env,
  id: string,
  previous: ModuleSpec[],
  { mode, packagePrefix }: { mode: EnvMode; packagePrefix: string },
): ModuleSpec {
  if (!MODULE_ID.test(id)) throw new Error(`ALLINONE_MODULES: id inválido "${id}" (a-z, 0-9)`);
  if (id === 'shell' || id === 'allinone')
    throw new Error(`ALLINONE_MODULES: "${id}" es reservado`);
  if (previous.some((m) => m.id === id)) throw new Error(`ALLINONE_MODULES: "${id}" repetido`);
  const prefix = modulePrefix(env, id);
  const clash = previous.find((m) => overlaps(m.prefix, prefix));
  if (clash)
    throw new Error(`prefijos superpuestos: ${clash.id} (${clash.prefix}) y ${id} (${prefix})`);
  const menv = moduleEnv(env, id, mode);
  const explicit = scopedEnv(env, id).PACKAGE?.trim();
  delete menv.PACKAGE;
  delete menv.PREFIX;
  return {
    id,
    prefix,
    source: explicit || defaultPackage(id, packagePrefix),
    explicitSource: Boolean(explicit),
    env: menv,
  };
}

function sharedRedisFrom(env: Env): string | undefined {
  const flag = (env.ALLINONE_SHARED_REDIS ?? '').trim().toLowerCase();
  if (flag && !TRUE.has(flag) && !FALSE.has(flag))
    throw new Error(`ALLINONE_SHARED_REDIS inválido: ${flag}`);
  const url = FALSE.has(flag) ? undefined : env.REDIS_URL?.trim() || undefined;
  if (TRUE.has(flag) && !url) throw new Error('ALLINONE_SHARED_REDIS=true requiere REDIS_URL');
  return url;
}

export function allInOneConfigFromEnv(env: Env = process.env): AllInOneConfig {
  const ids = list(env.ALLINONE_MODULES);
  if (ids.length === 0)
    throw new Error('ALLINONE_MODULES es obligatorio (p. ej. auth,admin,content)');
  const mode = (env.ALLINONE_ENV_MODE ?? 'inherit').trim();
  if (mode !== 'inherit' && mode !== 'strict')
    throw new Error(`ALLINONE_ENV_MODE inválido: ${mode} (usar inherit|strict)`);
  const packagePrefix = env.ALLINONE_PACKAGE_PREFIX ?? 'konnectere-';
  const modules: ModuleSpec[] = [];
  for (const id of ids) modules.push(parseModule(env, id, modules, { mode, packagePrefix }));
  const shellDir = env.ALLINONE_SERVE_SHELL?.trim();
  return {
    modules,
    modulesDir: env.ALLINONE_MODULES_DIR?.trim() || 'modules',
    port: positiveInt(env.PORT, 'PORT', 3000),
    host: env.HOST?.trim() || '0.0.0.0',
    shell: shellDir ? { dir: shellDir, env: shellEnv(env) } : undefined,
    sharedRedisUrl: sharedRedisFrom(env),
    shutdownTimeoutMs: positiveInt(
      env.ALLINONE_SHUTDOWN_TIMEOUT_MS,
      'ALLINONE_SHUTDOWN_TIMEOUT_MS',
      10_000,
    ),
    healthTimeoutMs: positiveInt(
      env.ALLINONE_HEALTH_TIMEOUT_MS,
      'ALLINONE_HEALTH_TIMEOUT_MS',
      3_000,
    ),
  };
}
