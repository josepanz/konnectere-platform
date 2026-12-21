// Lógica común del mecanismo MFE -> shell (ADR 0011). Sin efectos: se testea en lib.test.mjs.
import { DEFAULT_CONFIG, aliasName, matchMfePackage, resolveConfig } from './config.mjs';

/** Rama larga -> canal de dist-tag. */
export const CHANNEL_BY_BRANCH = { develop: 'beta', qa: 'next', master: 'latest' };
/** Canal -> rama larga del shell que lo recibe. */
export const TARGET_BY_CHANNEL = { beta: 'develop', next: 'qa', latest: 'master' };
/** dist-tag de npm de cada rama larga (para el reporte de atraso). */
export const CHANNELS = ['beta', 'next', 'latest'];

const AUTO_MERGE = 'auto-merge';
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DEFAULTS = resolveConfig(DEFAULT_CONFIG);

export function channelForBranch(branch) {
  return CHANNEL_BY_BRANCH[branch];
}

export function targetForChannel(channel) {
  return TARGET_BY_CHANNEL[channel];
}

/** `[auto-merge]`, `[mr]`/`[pr]`, `[skip]`/`[no-install]` (sin distinguir mayúsculas) presentes en un texto. */
export function parseKeywords(text) {
  const lower = String(text ?? '').toLowerCase();
  return {
    autoMerge: lower.includes('[auto-merge]'),
    mr: lower.includes('[mr]') || lower.includes('[pr]'),
    skip: lower.includes('[skip]') || lower.includes('[no-install]'),
  };
}

/**
 * Decide qué hacer con los textos del PR (título, descripción, commits).
 * - Sin palabra clave: nada.
 * - [skip]/[no-install] anula todo.
 * - Si hay [auto-merge] y [mr]/[pr] gana el más conservador (mr).
 * - En `latest` (master) auto-merge se degrada a mr.
 */
export function decideMode(texts, channel) {
  const flags = texts.map(parseKeywords);
  const any = (key) => flags.some((f) => f[key]);
  if (any('skip')) return { mode: 'skip', reason: '[skip]/[no-install] encontrado' };
  let mode;
  if (any('mr')) mode = 'mr';
  else if (any('autoMerge')) mode = AUTO_MERGE;
  if (!mode) return { mode: 'none', reason: 'sin palabra clave' };
  if (mode === AUTO_MERGE && channel === 'latest') {
    return { mode: 'mr', reason: 'auto-merge degradado a mr en latest (master)', degraded: true };
  }
  return { mode, reason: `[${mode}] encontrado` };
}

/** Decisión completa de notify: devuelve la acción y el payload del repository_dispatch. */
export function planNotify({
  branch,
  pkg,
  version,
  released,
  texts,
  forcedMode,
  config = DEFAULTS,
}) {
  const channel = channelForBranch(branch);
  if (!channel) return { action: 'none', reason: `la rama ${branch} no publica hacia el shell` };
  if (!released) return { action: 'none', reason: 'el release no publicó una versión nueva' };
  if (!matchMfePackage(config, pkg))
    return { action: 'none', reason: `paquete no soportado: ${pkg}`, error: true };
  if (!SEMVER.test(version ?? ''))
    return { action: 'none', reason: `versión inválida: ${version}`, error: true };
  const decision = forcedMode
    ? decideMode([`[${forcedMode}]`], channel)
    : decideMode(texts, channel);
  if (decision.mode === 'none' || decision.mode === 'skip') {
    return { action: 'none', reason: decision.reason };
  }
  return {
    action: 'dispatch',
    reason: decision.reason,
    payload: { package: pkg, version, channel, mode: decision.mode },
  };
}

/** Valida el payload que llega al shell y calcula rama destino, alias y nombre de rama del bump. */
export function planBump({ package: pkg, version, channel, mode }, config = DEFAULTS) {
  const match = matchMfePackage(config, pkg);
  if (!match)
    throw new Error(
      `paquete inválido: '${pkg}' (se espera ${config.scope}/${config.packagePrefix}<id>-web)`,
    );
  if (!SEMVER.test(version ?? '')) throw new Error(`versión inválida: '${version}'`);
  const target = targetForChannel(channel);
  if (!target) throw new Error(`canal inválido: '${channel}' (beta|next|latest)`);
  const normalized = String(mode ?? 'mr').toLowerCase();
  if (!['mr', AUTO_MERGE].includes(normalized))
    throw new Error(`modo inválido: '${mode}' (mr|auto-merge)`);
  const { id } = match;
  const owner = match.upstream ? config.upstream.owner : config.owner;
  return {
    id,
    alias: aliasName(config, id),
    spec: `npm:${pkg}@${version}`,
    target,
    // Producción siempre se revisa a mano.
    mode: target === 'master' && normalized === AUTO_MERGE ? 'mr' : normalized,
    branch: `mfe/${id}-${version}`,
    branchPrefix: `mfe/${id}-`,
    title: `chore(mfe): ${pkg} ${version}`,
    releaseUrl: `https://github.com/${owner}/${pkg.split('/')[1]}/releases/tag/v${version}`,
  };
}

/** Reemplaza el valor de la dependencia `alias` en el texto de un package.json sin re-serializarlo. */
export function replaceDependency(source, alias, spec) {
  const re = new RegExp(
    `("${alias.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"\\s*:\\s*")([^"]*)(")`,
    'g',
  );
  const matches = [...source.matchAll(re)];
  if (matches.length === 0) return { found: false };
  const previous = matches[0][2];
  return { found: true, previous, text: source.replace(re, `$1${spec}$3`) };
}

/** Atraso: compara la versión instalada (spec `npm:pkg@x.y.z` o rango) contra la del dist-tag. */
export function installedVersion(spec) {
  const m = /@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(spec ?? '');
  return m ? m[1] : undefined;
}

/** Paquete de un spec de alias `npm:@scope/nombre@version` (sin regex: evita backtracking super-lineal). */
export function aliasPackage(spec) {
  if (!spec?.startsWith('npm:@')) return undefined;
  const rest = spec.slice(4);
  const slash = rest.indexOf('/');
  const at = rest.indexOf('@', 1);
  if (slash < 2 || at <= slash + 1) return undefined;
  return rest.slice(0, at);
}
