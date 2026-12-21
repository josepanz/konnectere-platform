// Motor de renombrado de identidad (scope, owner, registry, nombre) compartido por `sync-templates` e `instantiate`.
// Con la configuración por defecto no cambia nada. Con otra, reescribe las referencias al ecosistema original.
// Los literales originales se arman desde `config.mjs` (no aparecen en claro aquí): un fork renombrado conserva el motor.
import {
  DEFAULT_CONFIG,
  ORIGINAL_BRAND as BRAND,
  ORIGINAL_OWNER as OWNER,
  resolveConfig,
} from '../mfe/config.mjs';

/** Librerías publicadas del ecosistema: en modo consume el repo sigue dependiendo de ellas (son del upstream). */
export const UPSTREAM_LIBS = [
  'ui',
  'auth-web',
  'contracts',
  'bff-kit',
  'eslint-config',
  'tsconfig',
  'prettier-config',
  'commitlint-config',
  'allinone',
  'e2e-kit',
];
/** Repos del ecosistema que una instancia en modo consume no copia (se referencian como `upstream-<x>`). */
export const UPSTREAM_REPOS = ['platform', 'ui', 'auth-web'];

const ORIGINAL = resolveConfig(DEFAULT_CONFIG);
const CODE_FILE = /\.(?:[cm]?[jt]sx?|vue)$/;
const LIBS = UPSTREAM_LIBS.join('|');
const REPOS = UPSTREAM_REPOS.join('|');
const PLACEHOLDER = /\uE000(\d+)\uE001/g;
const CAPITAL = BRAND.charAt(0).toUpperCase() + BRAND.slice(1);

/** ¿La identidad pedida es la del ecosistema original (nada que reescribir)? */
export function isOriginalIdentity(config) {
  return Object.keys(ORIGINAL).every((key) => key === 'upstream' || config[key] === ORIGINAL[key]);
}

const capitalize = (text) =>
  text
    .split('-')
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('');

const re = (source, flags = 'g') => new RegExp(source, flags);

/** Reglas de reescritura (en orden) para `config`. */
function rulesFor(config, consume) {
  const { name } = config;
  const underscored = name.replaceAll('-', '_');
  return [
    [re(`${BRAND}\\.config\\.json`), 'platform.config.json'],
    [re('npm\\.pkg\\.github\\.com'), config.registry],
    [re(`ghcr\\.io/${OWNER}/`), `${config.imageRegistry}/`],
    ...(consume
      ? [
          [
            re(`https://github\\.com/${OWNER}/${BRAND}-(${REPOS})/(?:blob|tree)/[a-z]+/`),
            'upstream-$1/',
          ],
          [re(`${BRAND}-(${REPOS})(?![a-z0-9])`), 'upstream-$1'],
        ]
      : []),
    [re(`@${OWNER}/${BRAND}-`), `${config.scope}/${config.packagePrefix}`],
    [re(`@${OWNER}/\\*`), `${config.scope}/*`],
    [re(`@${OWNER}:registry`), `${config.scope}:registry`],
    [re(`scope: '@${OWNER}'`), `scope: '${config.scope}'`],
    [re(`@${BRAND}/`), `${config.aliasScope}/`],
    [re(`@${BRAND}(?![A-Za-z0-9/-])`), config.aliasScope],
    [re(`${OWNER}/${BRAND}-`), `${config.owner}/${name}-`],
    [re(`@${OWNER}`), `@${config.owner}`],
    [re(`${BRAND}-`), `${name}-`],
    [re(`${BRAND}_`), `${underscored}_`],
    [re(BRAND.toUpperCase()), underscored.toUpperCase()],
    [re(`${CAPITAL}(?=[A-Za-z0-9])`), capitalize(name)],
    [re(CAPITAL), config.displayName],
    [re(BRAND), name],
    [re(OWNER), config.owner],
  ];
}

/**
 * Reescribe `content` (texto) con la identidad `config`. `relPath` (posix) decide si es código (los identificadores
 * exportados del upstream, con el prefijo del ecosistema, se conservan en modo consume solo ahí).
 */
export function renameText(content, config, { relPath = '' } = {}) {
  if (isOriginalIdentity(config)) return content;
  const consume = Boolean(config.upstream);
  const kept = [];
  const protect = (text, pattern) =>
    text.replace(pattern, (match) => {
      kept.push(match);
      return `\uE000${kept.length - 1}\uE001`;
    });
  let out = content;
  if (consume) {
    out = protect(out, re(`@${OWNER}/${BRAND}-(?:${LIBS})(?![a-z0-9-])`));
    out = protect(out, re(`@${BRAND}/(?:${LIBS})(?![a-z0-9-])`));
    if (CODE_FILE.test(relPath)) out = protect(out, re(`\\b${CAPITAL}[A-Z][A-Za-z0-9]*`));
  }
  for (const [pattern, replacement] of rulesFor(config, consume)) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(PLACEHOLDER, (_m, i) => kept[Number(i)]);
}

/** Renombra un segmento o ruta (`<marca>-realm.json` -> `acme-realm.json`). */
export function renamePath(path, config) {
  if (isOriginalIdentity(config)) return path;
  return path
    .replace(re(`${BRAND}-`), `${config.name}-`)
    .replace(re(BRAND), config.name)
    .replace(re(OWNER), config.owner);
}

/** En modo consume el registry y la excepción de edad mínima cubren también el scope del upstream. */
export function withUpstreamScope(content, relPath, config) {
  if (isOriginalIdentity(config) || !config.upstream) return content;
  if (relPath === '.npmrc') {
    return `${content.trimEnd()}\n${config.upstream.scope}:registry=https://${config.registry}\n`;
  }
  if (relPath === 'pnpm-workspace.yaml') {
    return content.replace(
      new RegExp(`^( *- )'${config.scope}/\\*'$`, 'm'),
      `$&\n$1'${config.upstream.scope}/*'`,
    );
  }
  return content;
}
