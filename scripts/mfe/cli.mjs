#!/usr/bin/env node
// CLI de MFEs del shell (ADR 0011): `pnpm mfe:add|remove|list|sync-channel`.
//
//   mfe:add <id> [--channel beta|next|latest] [--mode build|remote --url <url> --env develop|qa|production]
//   mfe:remove <id> [--mode build|remote --env <ambiente>]
//   mfe:list [--offline]
//   mfe:sync-channel <beta|next|latest>
//
// Canal por defecto: se infiere de la rama actual (develop -> beta, qa -> next, master -> latest). En otras ramas
// (feature/*, etc.) el canal es `beta` salvo que se indique `--channel`. Se elige la versión más nueva por
// semver entre el dist-tag del canal y los más estables (beta: beta/next/latest, next: next/latest): si el canal no existe
// (un MFE que todavía no publicó `-beta`/`-next`) o quedó detrás de uno más estable, se usa ese y se avisa.
// Modo build: instala `<aliasScope>/<id>-web@npm:<scope>/<prefijo><id>-web@<versión exacta>` (valores de
// `konnectere.config.json`/`platform.config.json`; sin archivo: `@konnectere/<id>-web@npm:@josepanz/konnectere-<id>-web@...`;
// con `--upstream` el paquete sale del scope del upstream, ej. un MFE publicado por el ecosistema base) y edita
// src/modules/registry.ts y src/app.css entre marcadores. Modo remote: agrega/actualiza la entrada en
// k8s/overlays/<env>/remotes.json (Module Federation en runtime, sin instalar nada).
// El token del registro se toma de `npm_config_//npm.pkg.github.com/:_authToken` o NODE_AUTH_TOKEN; si faltan se pide
// a `gh auth token` y viaja sólo en el entorno del proceso hijo (nunca a disco ni a la salida).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  aliasName,
  loadConfig,
  mfeAliasPattern,
  packageName,
  resolveConfig,
} from './config.mjs';
import { compareSemver, newestForChannel } from './drift.mjs';
import { CHANNELS, CHANNEL_BY_BRANCH, aliasPackage, installedVersion } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENVS = ['develop', 'qa', 'production'];
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MARKERS = {
  imports: ['// mfe:imports:start', '// mfe:imports:end'],
  modules: ['// mfe:modules:start', '// mfe:modules:end'],
  sources: ['/* mfe:sources:start */', '/* mfe:sources:end */'],
};

// ---------------------------------------------------------------- funciones puras (testeadas en cli.test.mjs)

/** `crm` -> nombres derivados. El id puede venir con sufijo `-web`. `upstream` toma el paquete del scope upstream. */
export function names(rawId, config = resolveConfig(DEFAULT_CONFIG), { upstream = false } = {}) {
  const id = String(rawId ?? '').replace(/-web$/, '');
  if (!ID.test(id)) throw new Error(`id inválido: '${rawId}' (minúsculas, números y guiones)`);
  const camel = id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
  return {
    id,
    pkg: packageName(config, `${id}-web`, { upstream }),
    alias: aliasName(config, `${id}-web`),
    exportName: `${camel}Module`,
  };
}

export const specFor = (pkg, version) => `npm:${pkg}@${version}`;

/** Canal por defecto según la rama; cualquier otra rama usa `beta`. */
export function channelForBranch(branch) {
  return CHANNEL_BY_BRANCH[branch] ?? 'beta';
}

/** Versión instalada -> canal: sin prerelease = latest; `-beta.N`/`-next.N`; el resto (rc, dev) se informa tal cual. */
export function channelOfVersion(version) {
  if (!version) return '?';
  const pre = /-([0-9A-Za-z]+)(?:\.|$)/.exec(version)?.[1];
  return pre ?? 'latest';
}

/**
 * Resuelve la versión de un canal: la más nueva por semver entre su dist-tag y los de los canales más estables
 * (beta = max(beta, next, latest), next = max(next, latest), latest = latest). `channel` es el dist-tag elegido y
 * `fallback` indica que no es el pedido (no existe, o es más viejo que uno más estable).
 */
export function pickVersion(distTags, channel) {
  const best = newestForChannel(distTags, channel);
  if (!best) throw new Error(`el paquete no tiene dist-tag '${channel}' ni uno más estable`);
  return { version: best.version, channel: best.tag, fallback: best.tag !== channel };
}

function insertBetween(source, [start, end], line) {
  const a = source.indexOf(start);
  const b = source.indexOf(end);
  if (a === -1 || b === -1 || b < a) {
    throw new Error(`faltan los marcadores '${start}' / '${end}'`);
  }
  const block = source.slice(a + start.length, b);
  if (block.split('\n').some((l) => l.trim() === line.trim())) return source;
  // La indentación de las líneas nuevas es la del marcador de inicio.
  const indent = trailingBlanks(source.slice(0, a));
  const content = block.trimEnd();
  return `${source.slice(0, a + start.length)}${content}\n${indent}${line.trim()}\n${indent}${source.slice(b)}`;
}

/** Espacios y tabuladores al final de un texto (la indentación de la línea del marcador). */
function trailingBlanks(text) {
  let i = text.length;
  while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) i -= 1;
  return text.slice(i);
}

function removeBetween(source, [start, end], match) {
  const a = source.indexOf(start);
  const b = source.indexOf(end);
  if (a === -1 || b === -1 || b < a) {
    throw new Error(`faltan los marcadores '${start}' / '${end}'`);
  }
  const lines = source.slice(a + start.length, b).split('\n');
  const kept = lines.filter((l) => !match(l));
  return `${source.slice(0, a + start.length)}${kept.join('\n')}${source.slice(b)}`;
}

/** Agrega import y registro del manifest (idempotente). */
export function addToRegistry(source, { alias, exportName }) {
  const withImport = insertBetween(
    source,
    MARKERS.imports,
    `import { ${exportName} } from '${alias}';`,
  );
  return insertBetween(withImport, MARKERS.modules, `${exportName},`);
}

export function removeFromRegistry(source, { alias, exportName }) {
  const noImport = removeBetween(source, MARKERS.imports, (l) => l.includes(`'${alias}'`));
  return removeBetween(noImport, MARKERS.modules, (l) => l.trim() === `${exportName},`);
}

export const sourceLine = (alias) => `@source '../node_modules/${alias}/dist';`;

export function addSource(css, alias) {
  return insertBetween(css, MARKERS.sources, sourceLine(alias));
}

export function removeSource(css, alias) {
  return removeBetween(css, MARKERS.sources, (l) => l.trim() === sourceLine(alias));
}

/** MFEs registrados = los que tienen import en el bloque de marcadores de registry.ts. */
export function registeredAliases(registrySource, config = resolveConfig(DEFAULT_CONFIG)) {
  const a = registrySource.indexOf(MARKERS.imports[0]);
  const b = registrySource.indexOf(MARKERS.imports[1]);
  if (a === -1 || b === -1) return [];
  const alias = mfeAliasPattern(config).source.slice(1, -1);
  return [...registrySource.slice(a, b).matchAll(new RegExp(`from '(${alias})'`, 'g'))].map(
    (m) => m[1],
  );
}

/** Alta/actualización de una entrada de remotes.json (esquema RemoteRegistry: id, url, enabled). */
export function upsertRemote(list, { id, url, enabled = true }) {
  const entry = { id, url, enabled };
  const index = list.findIndex((r) => r.id === id);
  if (index === -1) return [...list, entry];
  return list.map((r, i) => (i === index ? { ...r, ...entry } : r));
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = rest[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else {
        flags[key] = next;
        i += 1;
      }
    } else positional.push(arg);
  }
  return { command, positional, flags };
}

// ---------------------------------------------------------------- efectos (inyectables para los tests)

function realDeps(root) {
  const config = loadConfig(root);
  const read = (p) => readFileSync(join(root, p), 'utf8');
  const write = (p, text) => writeFileSync(join(root, p), text);
  const tokenEnv = () => {
    const key = 'npm_config_//npm.pkg.github.com/:_authToken';
    if (process.env[key]) return process.env;
    const token =
      process.env.NODE_AUTH_TOKEN ||
      spawnSync('gh', ['auth', 'token'], { encoding: 'utf8' }).stdout?.trim();
    return token ? { ...process.env, [key]: token } : process.env;
  };
  return {
    config,
    read,
    write,
    exists: (p) => existsSync(join(root, p)),
    log: (msg) => console.log(`[mfe] ${msg}`),
    branch: () =>
      spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
        cwd: root,
        encoding: 'utf8',
      }).stdout.trim(),
    distTags: (pkg) => {
      const res = spawnSync('npm', ['view', pkg, 'dist-tags', '--json'], {
        cwd: root,
        encoding: 'utf8',
        env: tokenEnv(),
        shell: process.platform === 'win32',
      });
      if (res.status !== 0) {
        throw new Error(`npm view ${pkg} falló: ${(res.stderr || '').trim().split('\n')[0]}`);
      }
      return JSON.parse(res.stdout);
    },
    pnpm: (args) => {
      const res = spawnSync('pnpm', args, {
        cwd: root,
        stdio: 'inherit',
        env: tokenEnv(),
        shell: process.platform === 'win32',
      });
      if (res.status !== 0) throw new Error(`pnpm ${args.join(' ')} terminó con ${res.status}`);
    },
    installed: (alias) => {
      const path = join('node_modules', alias, 'package.json');
      return existsSync(join(root, path)) ? JSON.parse(read(path)).version : undefined;
    },
  };
}

const REGISTRY = 'src/modules/registry.ts';
const CSS = 'src/app.css';

function channelFrom(flags, deps) {
  const channel = flags.channel ?? channelForBranch(deps.branch());
  if (!CHANNELS.includes(channel))
    throw new Error(`canal inválido: '${channel}' (beta|next|latest)`);
  return channel;
}

export function install(deps, entries) {
  // entries: [{ alias, pkg, version }]; versión exacta (el bump y el drift la comparan).
  deps.pnpm([
    'add',
    '--save-exact',
    ...entries.map((e) => `${e.alias}@${specFor(e.pkg, e.version)}`),
  ]);
}

const configOf = (deps) => deps.config ?? resolveConfig(DEFAULT_CONFIG);

export function add(deps, positional, flags) {
  const n = names(positional[0], configOf(deps), { upstream: Boolean(flags.upstream) });
  const mode = flags.mode ?? 'build';
  if (!['build', 'remote'].includes(mode)) throw new Error(`modo inválido: '${mode}'`);

  if (mode === 'remote') {
    if (!flags.url || flags.url === true) throw new Error('--mode remote requiere --url <url>');
    if (!ENVS.includes(flags.env)) throw new Error(`--env requerido: ${ENVS.join('|')}`);
    const parsed = new URL(flags.url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('la url debe ser http(s)');
    const file = `k8s/overlays/${flags.env}/remotes.json`;
    const list = JSON.parse(deps.read(file));
    deps.write(
      file,
      `${JSON.stringify(upsertRemote(list, { id: n.id, url: flags.url }), null, 2)}\n`,
    );
    deps.log(`remote '${n.id}' -> ${flags.url} en ${file} (activarlo requiere MF_ENABLED=true).`);
    return;
  }

  const channel = channelFrom(flags, deps);
  const picked = pickVersion(deps.distTags(n.pkg), channel);
  if (picked.fallback) {
    deps.log(
      `${n.pkg}: el canal '${channel}' no existe o está detrás de '${picked.channel}': se usa ${picked.version} (${picked.channel}). Cuando ${channel} la supere, corré mfe:sync-channel ${channel}.`,
    );
  }
  install(deps, [{ ...n, version: picked.version }]);
  deps.write(REGISTRY, addToRegistry(deps.read(REGISTRY), n));
  deps.write(CSS, addSource(deps.read(CSS), n.alias));
  deps.log(`${n.alias} -> ${specFor(n.pkg, picked.version)} (canal ${picked.channel}) registrado.`);
}

export function remove(deps, positional, flags) {
  const n = names(positional[0], configOf(deps));
  if ((flags.mode ?? 'build') === 'remote') {
    if (!ENVS.includes(flags.env)) throw new Error(`--env requerido: ${ENVS.join('|')}`);
    const file = `k8s/overlays/${flags.env}/remotes.json`;
    const list = JSON.parse(deps.read(file)).filter((r) => r.id !== n.id);
    deps.write(file, `${JSON.stringify(list, null, 2)}\n`);
    deps.log(`remote '${n.id}' quitado de ${file}.`);
    return;
  }
  deps.write(REGISTRY, removeFromRegistry(deps.read(REGISTRY), n));
  deps.write(CSS, removeSource(deps.read(CSS), n.alias));
  const pkg = JSON.parse(deps.read('package.json'));
  if (pkg.dependencies?.[n.alias] || pkg.devDependencies?.[n.alias]) deps.pnpm(['remove', n.alias]);
  deps.log(`${n.alias} quitado del registro y de las dependencias.`);
}

/** Filas de `mfe:list`: una por MFE registrado. `tags` = dist-tags por paquete (vacío en modo offline). */
export function listRows(deps, { offline = false } = {}) {
  const pkgJson = JSON.parse(deps.read('package.json'));
  const all = { ...pkgJson.devDependencies, ...pkgJson.dependencies };
  return registeredAliases(deps.read(REGISTRY), configOf(deps)).map((alias) => {
    const spec = all[alias] ?? '';
    const pkg = aliasPackage(spec) ?? '';
    const installed = deps.installed(alias) ?? installedVersion(spec);
    const channel = channelOfVersion(installed);
    let latestOfChannel;
    if (!offline && pkg) latestOfChannel = newestForChannel(deps.distTags(pkg), channel)?.version;
    const behind =
      installed && latestOfChannel ? compareSemver(installed, latestOfChannel) < 0 : undefined;
    return { alias, pkg, installed, channel, latestOfChannel, behind };
  });
}

export function list(deps, flags) {
  const rows = listRows(deps, { offline: Boolean(flags.offline) });
  if (rows.length === 0) return deps.log('no hay MFEs registrados.');
  const out = rows.map((r) =>
    [
      r.alias.padEnd(28),
      String(r.installed ?? '?').padEnd(16),
      r.channel.padEnd(8),
      r.behind === undefined ? 'sin dato' : r.behind ? `ATRASADO (${r.latestOfChannel})` : 'al día',
    ].join(' '),
  );
  deps.log(`${'MFE'.padEnd(28)} ${'instalado'.padEnd(16)} ${'canal'.padEnd(8)} estado`);
  out.forEach((line) => deps.log(line));
}

export function syncChannel(deps, positional) {
  const channel = positional[0];
  if (!CHANNELS.includes(channel)) throw new Error('uso: mfe:sync-channel <beta|next|latest>');
  const pkgJson = JSON.parse(deps.read('package.json'));
  const all = { ...pkgJson.devDependencies, ...pkgJson.dependencies };
  const entries = [];
  for (const alias of registeredAliases(deps.read(REGISTRY), configOf(deps))) {
    const spec = all[alias] ?? '';
    const pkg = aliasPackage(spec);
    if (!pkg) continue;
    const picked = pickVersion(deps.distTags(pkg), channel);
    if (picked.fallback) {
      deps.log(
        `${pkg}: '${channel}' no existe o está detrás de '${picked.channel}': se usa ${picked.version}.`,
      );
    }
    if (installedVersion(spec) === picked.version) {
      deps.log(`${alias} ya está en ${picked.version}.`);
      continue;
    }
    entries.push({ alias, pkg, version: picked.version });
  }
  if (entries.length === 0) return deps.log(`sin cambios para el canal ${channel}.`);
  install(deps, entries);
  entries.forEach((e) => deps.log(`${e.alias} -> ${e.version}`));
}

export function run(argv, deps = realDeps(ROOT)) {
  const { command, positional, flags } = parseArgs(argv);
  switch (command) {
    case 'add':
      return add(deps, positional, flags);
    case 'remove':
      return remove(deps, positional, flags);
    case 'list':
      return list(deps, flags);
    case 'sync-channel':
      return syncChannel(deps, positional);
    default:
      throw new Error(
        'uso: mfe:add <id> [--channel c] [--upstream] [--mode build|remote --url u --env e] | mfe:remove <id> | mfe:list | mfe:sync-channel <canal>',
      );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run(process.argv.slice(2));
  } catch (error) {
    console.error(`[mfe] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
