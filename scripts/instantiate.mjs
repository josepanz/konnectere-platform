#!/usr/bin/env node
// Instancia el ecosistema para un sistema nuevo (`pnpm knx:new`): copia y renombra los repos elegidos, sin historia
// git, y verifica que no queden restos del nombre original.
//
//   pnpm knx:new --name acme --display "Acme Backoffice" --owner acme-org --scope @acme --dest ../acme \
//     --modules shell,auth-bff,admin-bff,admin-web,content,content-web[,crm-bff,crm-web] \
//     [--mode consume|fork] [--registry npm.pkg.github.com] [--image-registry ghcr.io/<owner>] \
//     [--source <carpeta con los repos originales>] [--tech-prefix acx] [--strict] [--force] [--no-git] [--dry-run]
//
// - consume (default): copia los repos de aplicación y sigue dependiendo de las librerías publicadas del upstream
//   (`ui`, `auth-web`, `contracts`, `bff-kit`, configs) por versión; el upstream se actualiza con Dependabot.
// - fork: además copia y renombra las librerías (`ui`, `auth-web`, `platform`) para publicarlas bajo el scope nuevo.
// - Los prefijos técnicos del runtime (`knx_sid`, `__KNX_ENV__`, GUC `knx.*`, `data-knx-*`) se conservan; `--tech-prefix`
//   los cambia de forma consistente y exige `--mode fork` (los define bff-kit/ui, que en consume son del upstream).
// - Al final se verifica el árbol: cualquier resto del nombre original es un error (archivo:línea). En consume solo se
//   permiten las dependencias declaradas del upstream (ver `allowedTokens`); `--strict` no permite nada.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { removeFromRegistry, removeSource, registeredAliases, names } from './mfe/cli.mjs';
import {
  DEFAULT_CONFIG,
  ORIGINAL_BRAND as BRAND,
  ORIGINAL_OWNER as OWNER,
  resolveConfig,
} from './mfe/config.mjs';
import { UPSTREAM_LIBS, renamePath, renameText, withUpstreamScope } from './lib/identity.mjs';

const PLATFORM_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INITIAL_VERSION = '0.1.0';
const CONFIG_OUT = 'platform.config.json';

/** Repos de aplicación seleccionables con `--modules`: módulo -> { web?, shell?, mfe? }. */
export const APP_MODULES = {
  shell: { kind: 'shell' },
  'auth-bff': { kind: 'bff' },
  'admin-bff': { kind: 'bff' },
  'admin-web': { kind: 'mfe' },
  content: { kind: 'bff' },
  'content-web': { kind: 'mfe' },
  'crm-bff': { kind: 'bff' },
  'crm-web': { kind: 'mfe' },
};
/** Librerías: solo se copian en modo fork (en consume son del upstream). */
export const LIB_MODULES = ['platform', 'ui', 'auth-web'];

const EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  'coverage',
  'test-results',
  'playwright-report',
  'graphify-out',
  '.turbo',
  '.vite',
  '.idea',
  '.vscode',
]);
const EXCLUDED_FILES = new Set(['pnpm-lock.yaml', 'CHANGELOG.md', '.DS_Store']);
const ENV_TEMPLATE = /\.(?:example|template|sample)$/;
// Rutas del propio motor de instanciado: no se copian a un fork de platform (los tests fijan la identidad original).
const PLATFORM_EXCLUDED = new Set([
  'scripts/instantiate.mjs',
  'scripts/instantiate.test.mjs',
  'scripts/lib/identity.test.mjs',
  'scripts/mfe/config.test.mjs',
]);
const BINARY_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.zip',
  '.gz',
  '.mp4',
]);
const CODE_FILE = /\.(?:[cm]?[jt]sx?|vue)$/;
const FIND = new RegExp(`${BRAND}|${OWNER}`, 'i');
const LIBS = UPSTREAM_LIBS.join('|');

const NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

// ---------------------------------------------------------------- argumentos

const VALUE_FLAGS = {
  '--name': 'name',
  '--display': 'display',
  '--owner': 'owner',
  '--scope': 'scope',
  '--dest': 'dest',
  '--modules': 'modules',
  '--mode': 'mode',
  '--registry': 'registry',
  '--image-registry': 'imageRegistry',
  '--source': 'source',
  '--tech-prefix': 'techPrefix',
};
const BOOL_FLAGS = {
  '--dry-run': 'dryRun',
  '--force': 'force',
  '--strict': 'strict',
  '--no-git': 'noGit',
};

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (VALUE_FLAGS[arg]) {
      const value = argv[(i += 1)];
      if (value === undefined || value.startsWith('--'))
        throw new Error(`${arg} requiere un valor`);
      args[VALUE_FLAGS[arg]] = value;
    } else if (BOOL_FLAGS[arg]) args[BOOL_FLAGS[arg]] = true;
    else throw new Error(`argumento desconocido: ${arg}`);
  }
  return args;
}

/** Valida y completa las opciones. Devuelve `{ config, modules, mode, ... }`. */
export function resolveOptions(args, { platformRoot = PLATFORM_ROOT } = {}) {
  const { name, owner, dest } = args;
  if (!name || !owner || !dest) throw new Error('requeridos: --name, --owner y --dest');
  if (!NAME_RE.test(name))
    throw new Error(`--name inválido: '${name}' (minúsculas, números y guiones)`);
  if (new RegExp(`${BRAND}|${OWNER}`).test(`${name}${owner}${args.scope ?? ''}`)) {
    throw new Error(
      'el nombre, el owner y el scope no pueden contener el nombre del ecosistema original',
    );
  }
  const mode = args.mode ?? 'consume';
  if (!['consume', 'fork'].includes(mode))
    throw new Error(`--mode inválido: '${mode}' (consume|fork)`);
  if (args.techPrefix && mode !== 'fork') throw new Error('--tech-prefix requiere --mode fork');
  if (args.techPrefix && !/^[a-z][a-z0-9]{1,7}$/.test(args.techPrefix)) {
    throw new Error(`--tech-prefix inválido: '${args.techPrefix}' (2 a 8 letras/números)`);
  }
  const requested = (args.modules ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  if (requested.length === 0) throw new Error('--modules requiere al menos un módulo');
  const unknown = requested.filter((m) => !APP_MODULES[m] && !LIB_MODULES.includes(m));
  if (unknown.length > 0) {
    throw new Error(
      `módulo(s) desconocido(s): ${unknown.join(', ')} (válidos: ${[...Object.keys(APP_MODULES), ...LIB_MODULES].join(', ')})`,
    );
  }
  const libsRequested = requested.filter((m) => LIB_MODULES.includes(m));
  if (mode === 'consume' && libsRequested.length > 0) {
    throw new Error(
      `${libsRequested.join(', ')} son librerías del upstream: solo se copian con --mode fork`,
    );
  }
  const apps = requested.filter((m) => APP_MODULES[m]);
  const modules = mode === 'fork' ? [...new Set([...apps, ...LIB_MODULES])] : apps;
  const config = resolveConfig({
    name,
    displayName: args.display ?? name.charAt(0).toUpperCase() + name.slice(1),
    scope: args.scope ?? `@${name}`,
    owner,
    packagePrefix: `${name}-`,
    aliasScope: args.scope ?? `@${name}`,
    registry: args.registry ?? DEFAULT_CONFIG.registry,
    imageRegistry: args.imageRegistry ?? `ghcr.io/${owner}`,
    upstream: mode === 'fork' ? null : { version: upstreamVersion(platformRoot) },
  });
  return {
    config,
    mode,
    modules,
    dest: resolve(args.dest),
    source: resolve(args.source ?? dirname(platformRoot)),
    techPrefix: args.techPrefix,
    strict: Boolean(args.strict),
    force: Boolean(args.force),
    dryRun: Boolean(args.dryRun),
    git: !args.noGit,
    upstreamVersion: upstreamVersion(platformRoot),
  };
}

function upstreamVersion(platformRoot) {
  try {
    const pkg = JSON.parse(
      readFileSync(join(platformRoot, 'packages/bff-kit/package.json'), 'utf8'),
    );
    return pkg.version;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- lectura del origen

/** Archivos de un repo origen: `{ rel (posix), abs, mode }`, sin artefactos, secretos ni lockfiles. */
export function listSourceFiles(root, { platform = false } = {}) {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name) && !entry.name.startsWith('dist')) visit(abs);
        continue;
      }
      if (!entry.isFile() || isExcludedFile(entry.name)) continue;
      const rel = relative(root, abs).split(sep).join('/');
      if (platform && PLATFORM_EXCLUDED.has(rel)) continue;
      out.push({ rel, abs, mode: statSync(abs).mode });
    }
  };
  visit(root);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function isExcludedFile(name) {
  if (EXCLUDED_FILES.has(name) || name.endsWith('.pdf') || name.endsWith('.tsbuildinfo'))
    return true;
  if (name === `${BRAND}.config.json` || name === CONFIG_OUT || name.endsWith('.log')) return true;
  return (name === '.env' || name.startsWith('.env.')) && !ENV_TEMPLATE.test(name);
}

const isBinary = (rel, data) =>
  BINARY_EXT.has(rel.slice(rel.lastIndexOf('.')).toLowerCase()) || data.includes(0);

// ---------------------------------------------------------------- transformación

function techPrefixRules(prefix) {
  const upper = prefix.toUpperCase();
  return [
    [/\bknx(?=[_.:-])/g, prefix],
    [/\bKNX(?=_)/g, upper],
    [/__KNX_/g, `__${upper}_`],
    [/\bKNX_/g, `${upper}_`],
  ];
}

function transformPackageJson(text, ctx, repo) {
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof pkg.version === 'string' && pkg.version !== '0.0.0') pkg.version = INITIAL_VERSION;
  const own = `npm:${ctx.config.scope}/${ctx.config.packagePrefix}`;
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    const deps = pkg[field];
    if (!deps) continue;
    for (const [alias, spec] of Object.entries(deps)) {
      if (typeof spec === 'string' && spec.startsWith(own)) {
        deps[alias] = `${spec.slice(0, spec.lastIndexOf('@'))}@${INITIAL_VERSION}`;
      }
      if (repo.kind === 'shell' && ctx.removedAliases.has(alias)) delete deps[alias];
    }
  }
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** Alias `<aliasScope>/<id>-web` registrados en el shell cuyo MFE no está entre los módulos elegidos. */
function unselectedAliases(sources, ctx) {
  const selected = new Set(ctx.modules.filter((m) => m.endsWith('-web')));
  const found = new Set();
  const registry = sources['src/modules/registry.ts'];
  if (registry) {
    for (const alias of registeredAliases(registry, ctx.config)) {
      const id = alias.slice(ctx.config.aliasScope.length + 1);
      if (!selected.has(id)) found.add(alias);
    }
  }
  return found;
}

function transformShellFile(rel, text, ctx) {
  if (rel === 'src/modules/registry.ts' || rel === 'src/app.css') {
    let out = text;
    for (const alias of ctx.removedAliases) {
      const n = names(alias.slice(ctx.config.aliasScope.length + 1), ctx.config);
      out = rel === 'src/app.css' ? removeSource(out, n.alias) : removeFromRegistry(out, n);
    }
    return out;
  }
  return text;
}

/**
 * Transforma un repo origen en memoria. `files`: [{ rel, data: Buffer }]. Devuelve [{ rel, data, binary }] con las rutas
 * y el contenido ya renombrados, más el `platform.config.json` y un CHANGELOG nuevo.
 */
export function transformRepo({ repo, files, ctx }) {
  const { config } = ctx;
  const texts = Object.fromEntries(
    files.filter((f) => !isBinary(f.rel, f.data)).map((f) => [f.rel, f.data.toString('utf8')]),
  );
  const renamedSources = Object.fromEntries(
    Object.entries(texts).map(([rel, text]) => [rel, renameText(text, config, { relPath: rel })]),
  );
  const repoCtx = {
    ...ctx,
    removedAliases: repo.kind === 'shell' ? unselectedAliases(renamedSources, ctx) : new Set(),
  };
  const out = files.map(({ rel, data, mode }) => {
    const target = renamePath(rel, config);
    if (isBinary(rel, data)) return { rel: target, data, binary: true, mode };
    let text = renamedSources[rel];
    text = withUpstreamScope(text, rel, config);
    if (ctx.techPrefix) {
      for (const [pattern, replacement] of techPrefixRules(ctx.techPrefix))
        text = text.replace(pattern, replacement);
    }
    if (basename(rel) === 'package.json') text = transformPackageJson(text, repoCtx, repo);
    if (repo.kind === 'shell') text = transformShellFile(rel, text, repoCtx);
    return { rel: target, data: Buffer.from(text, 'utf8'), binary: false, mode };
  });
  out.push({
    rel: CONFIG_OUT,
    data: Buffer.from(`${JSON.stringify(configFile(ctx), null, 2)}\n`),
    binary: false,
  });
  out.push({
    rel: 'CHANGELOG.md',
    data: Buffer.from('# Changelog\n\nLas versiones y notas las genera semantic-release.\n'),
    binary: false,
  });
  return out;
}

function configFile({ config, mode, upstreamVersion: version }) {
  const { upstream, ...own } = config;
  return mode === 'fork' ? own : { ...own, upstream: { ...upstream, version } };
}

// ---------------------------------------------------------------- verificación de restos

/** Quita de una línea lo que el modo consume permite conservar (dependencias declaradas del upstream). */
function allowedTokens(line, rel, { strict, consume }) {
  if (strict || !consume) return line;
  let out = line
    .replace(new RegExp(`@${OWNER}/${BRAND}-(?:${LIBS})(?![a-z0-9-])`, 'g'), '')
    .replace(new RegExp(`@${BRAND}/(?:${LIBS})(?![a-z0-9-])`, 'g'), '');
  if (CODE_FILE.test(rel))
    out = out.replace(
      new RegExp(`\\b${BRAND.charAt(0).toUpperCase()}${BRAND.slice(1)}[A-Z][A-Za-z0-9]*`, 'g'),
      '',
    );
  const base = basename(rel);
  if (base === '.npmrc' || base === 'pnpm-workspace.yaml') out = out.replaceAll(`@${OWNER}`, '');
  return out;
}

/**
 * Busca restos del nombre original. `files`: [{ rel, data, binary }]. Devuelve `archivo:línea: texto` (o `archivo
 * (nombre)` para rutas). En consume, `platform.config.json` (bloque `upstream`) se permite entero.
 */
export function findLeftovers(files, { strict = false, consume = false } = {}) {
  const found = [];
  for (const { rel, data, binary } of files) {
    if (FIND.test(rel)) found.push(`${rel} (nombre de archivo)`);
    if (binary || (!strict && consume && rel === CONFIG_OUT)) continue;
    const lines = data.toString('utf8').split('\n');
    lines.forEach((line, index) => {
      if (FIND.test(allowedTokens(line, rel, { strict, consume }))) {
        found.push(`${rel}:${index + 1}: ${line.trim().slice(0, 120)}`);
      }
    });
  }
  return found;
}

/** Lee un árbol ya escrito (para la verificación final en disco). */
export function readTree(root) {
  return walkAll(root).map((abs) => {
    const data = readFileSync(abs);
    const rel = relative(root, abs).split(sep).join('/');
    return { rel, data, binary: isBinary(rel, data) };
  });
}

function walkAll(root) {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '.git' && entry.name !== 'node_modules') visit(abs);
      } else if (entry.isFile()) out.push(abs);
    }
  };
  visit(root);
  return out;
}

// ---------------------------------------------------------------- orquestación

/** Repo origen y destino de un módulo. */
export function repoOf(moduleId, ctx) {
  const kind = APP_MODULES[moduleId]?.kind ?? 'lib';
  return {
    module: moduleId,
    kind,
    source: join(ctx.source, `${BRAND}-${moduleId}`),
    name: `${ctx.config.name}-${moduleId}`,
    dir: join(ctx.dest, `${ctx.config.name}-${moduleId}`),
  };
}

function git(cwd, args) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- herramienta de CLI de desarrollo (git): se resuelve por PATH a propósito
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0)
    throw new Error(`git ${args.join(' ')}: ${(res.stderr || res.stdout).trim()}`);
}

function initGit(dir, ctx) {
  const identity = [
    '-c',
    `user.name=${ctx.config.name}-bot`,
    '-c',
    `user.email=${ctx.config.name}-bot@users.noreply.github.com`,
    '-c',
    'commit.gpgsign=false',
  ];
  if (!existsSync(join(dir, '.git'))) git(dir, ['init', '-b', 'master']);
  git(dir, ['add', '-A']);
  const staged = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: dir });
  if (staged.status === 0) return;
  git(dir, [
    ...identity,
    'commit',
    '-m',
    `chore: instancia desde ${BRAND} ${ctx.upstreamVersion ?? ''}`.trim(),
  ]);
  for (const branch of ['qa', 'develop']) {
    const exists = spawnSync('git', ['rev-parse', '--verify', branch], { cwd: dir }).status === 0;
    if (!exists) git(dir, ['branch', branch]);
  }
  git(dir, ['checkout', 'develop']);
}

function writeRepo(repo, output, ctx) {
  mkdirSync(repo.dir, { recursive: true });
  for (const file of output) {
    const target = join(repo.dir, ...file.rel.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.data);
    if (file.mode && process.platform !== 'win32') chmodSync(target, file.mode & 0o777);
  }
  if (ctx.git) initGit(repo.dir, ctx);
}

/**
 * Instancia los repos. Devuelve `{ repos: [{ name, dir, files }], leftovers }`; con restos lanza un error (sin escribir).
 * `--dry-run` calcula y verifica sin escribir.
 */
export function instantiate(options) {
  const ctx = options;
  const repos = ctx.modules.map((m) => repoOf(m, ctx));
  for (const repo of repos) {
    if (!existsSync(repo.source)) throw new Error(`no existe el repo origen: ${repo.source}`);
    if (!ctx.force && !ctx.dryRun && existsSync(repo.dir)) {
      throw new Error(
        `el destino ya existe: ${repo.dir} (usar --force para sobrescribir los archivos generados)`,
      );
    }
  }
  const planned = repos.map((repo) => {
    const files = listSourceFiles(repo.source, { platform: repo.module === 'platform' }).map(
      (f) => ({
        ...f,
        data: readFileSync(f.abs),
      }),
    );
    return { repo, output: transformRepo({ repo, files, ctx }) };
  });
  const leftovers = planned.flatMap(({ repo, output }) =>
    findLeftovers(output, { strict: ctx.strict, consume: ctx.mode === 'consume' }).map(
      (l) => `${repo.name}/${l}`,
    ),
  );
  if (leftovers.length > 0) {
    throw new Error(
      `quedaron restos del nombre original (${leftovers.length}):\n  ${leftovers.join('\n  ')}`,
    );
  }
  if (!ctx.dryRun) {
    for (const { repo, output } of planned) {
      writeRepo(repo, output, ctx);
      const onDisk = findLeftovers(readTree(repo.dir), {
        strict: ctx.strict,
        consume: ctx.mode === 'consume',
      });
      if (onDisk.length > 0) {
        throw new Error(`restos en ${repo.dir}:\n  ${onDisk.join('\n  ')}`);
      }
    }
  }
  return {
    repos: planned.map(({ repo, output }) => ({
      name: repo.name,
      dir: repo.dir,
      files: output.map((f) => f.rel),
    })),
    leftovers: [],
  };
}

function main() {
  try {
    const options = resolveOptions(parseArgs(process.argv.slice(2)));
    const { repos } = instantiate(options);
    const prefix = options.dryRun ? '[dry-run] ' : '';
    for (const repo of repos)
      console.log(`${prefix}${repo.name}: ${repo.files.length} archivo(s) -> ${repo.dir}`);
    console.log(
      `${prefix}verificación de restos: OK (${options.strict ? 'estricta' : options.mode}).`,
    );
    if (!options.dryRun) {
      console.log(
        'Siguiente paso en cada repo: pnpm install (se genera un lockfile nuevo) y crear el repositorio remoto.',
      );
    }
  } catch (error) {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
