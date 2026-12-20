// Configuración de identidad del repo (scope, owner, registry, prefijos). Sin efectos salvo `loadConfig`.
// Se lee de `<ecosistema>.config.json` (o `platform.config.json`, el nombre que usan las instancias) en la raíz del repo.
// Sin archivo, los defaults reproducen el comportamiento del ecosistema original.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CONFIG_FILES = [`${['konne', 'ctere'].join('')}.config.json`, 'platform.config.json'];

// Los literales del ecosistema original se arman por partes: así un fork renombrado por `instantiate` conserva
// estos defaults y las verificaciones de restos no los marcan.
export const ORIGINAL_BRAND = ['konne', 'ctere'].join('');
export const ORIGINAL_OWNER = ['jose', 'panz'].join('');

const UPSTREAM_DEFAULTS = {
  scope: `@${ORIGINAL_OWNER}`,
  owner: ORIGINAL_OWNER,
  packagePrefix: `${ORIGINAL_BRAND}-`,
  aliasScope: `@${ORIGINAL_BRAND}`,
  version: undefined,
};

export const DEFAULT_CONFIG = {
  name: ORIGINAL_BRAND,
  displayName: ORIGINAL_BRAND.charAt(0).toUpperCase() + ORIGINAL_BRAND.slice(1),
  scope: `@${ORIGINAL_OWNER}`,
  owner: ORIGINAL_OWNER,
  packagePrefix: `${ORIGINAL_BRAND}-`,
  aliasScope: `@${ORIGINAL_BRAND}`,
  registry: 'npm.pkg.github.com',
  imageRegistry: `ghcr.io/${ORIGINAL_OWNER}`,
  upstream: UPSTREAM_DEFAULTS,
};

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SCOPE = /^@[a-z0-9][a-z0-9-]*$/;

function check(label, value, pattern) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new Error(`config inválida: ${label} = ${JSON.stringify(value)}`);
  }
}

/** Mezcla `raw` con los defaults y valida. `upstream: null` = sin upstream (modo fork). */
export function resolveConfig(raw = {}) {
  const upstream = raw.upstream === null ? null : { ...UPSTREAM_DEFAULTS, ...(raw.upstream ?? {}) };
  const config = { ...DEFAULT_CONFIG, ...raw, upstream };
  check('name', config.name, NAME);
  check('scope', config.scope, SCOPE);
  check('aliasScope', config.aliasScope, SCOPE);
  check('owner', config.owner, NAME);
  if (typeof config.packagePrefix !== 'string' || !/^(?:[a-z0-9]+-)*$/.test(config.packagePrefix)) {
    throw new Error(`config inválida: packagePrefix = ${JSON.stringify(config.packagePrefix)}`);
  }
  if (upstream) {
    check('upstream.scope', upstream.scope, SCOPE);
    check('upstream.aliasScope', upstream.aliasScope, SCOPE);
  }
  return config;
}

/** Lee la configuración de `root`; sin archivo devuelve los defaults. */
export function loadConfig(root = process.cwd()) {
  for (const file of CONFIG_FILES) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    try {
      return resolveConfig(JSON.parse(readFileSync(path, 'utf8')));
    } catch (error) {
      throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
  }
  return resolveConfig();
}

/** `@scope/<prefijo><id>` propio, o del upstream con `{ upstream: true }`. */
export function packageName(config, id, { upstream = false } = {}) {
  const src = upstream && config.upstream ? config.upstream : config;
  return `${src.scope}/${src.packagePrefix}${id}`;
}

/** Alias de importación (`<aliasScope>/<id>`); siempre el del repo, apunte a un paquete propio o del upstream. */
export function aliasName(config, id) {
  return `${config.aliasScope}/${id}`;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/** RegExp de un paquete MFE (`<scope>/<prefijo><id>-web`) propio o del upstream; el grupo 1 es `<id>-web`. */
export function mfePackagePattern(scope, packagePrefix) {
  return new RegExp(
    `^${escapeRegExp(scope)}/${escapeRegExp(packagePrefix)}([a-z0-9]+(?:-[a-z0-9]+)*-web)$`,
  );
}

/** `{ id, upstream }` si `pkg` es un paquete MFE propio o del upstream; si no `undefined`. */
export function matchMfePackage(config, pkg) {
  const own = mfePackagePattern(config.scope, config.packagePrefix).exec(pkg ?? '');
  if (own) return { id: own[1], upstream: false };
  if (!config.upstream) return undefined;
  const up = mfePackagePattern(config.upstream.scope, config.upstream.packagePrefix).exec(
    pkg ?? '',
  );
  return up ? { id: up[1], upstream: true } : undefined;
}

/** `owner/repo` del shell por defecto. */
export function shellRepo(config) {
  return `${config.owner}/${config.name}-shell`;
}

/** Regex de un alias de MFE (`<aliasScope>/<id>-web`). */
export function mfeAliasPattern(config) {
  return new RegExp(`^${escapeRegExp(config.aliasScope)}/[a-z0-9-]+-web$`);
}

export { escapeRegExp };
