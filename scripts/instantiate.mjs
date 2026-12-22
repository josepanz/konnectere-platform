#!/usr/bin/env node
// Instancia el ecosistema para un sistema nuevo (`pnpm knx:new`): copia y renombra los repos elegidos, sin historia
// git, y verifica que no queden restos del nombre original.
//
//   pnpm knx:new --name acme --display "Acme Backoffice" --owner acme-org --scope @acme --dest ../acme \
//     --modules shell,auth-bff,admin-bff,admin-web,content,content-web[,crm-bff,crm-web] \
//     [--mode consume|fork] [--registry npm.pkg.github.com] [--image-registry ghcr.io/<owner>] \
//     [--source <carpeta con los repos originales>] [--cookie-prefix acme] [--tech-prefix acx] [--strict] [--force]
//     [--no-git] [--dry-run]
//   pnpm knx:new --add-proxy-bff <id> --upstream <url> --dest <instancia>   (agrega un BFF proxy a una instancia)
//   pnpm knx:new --add-web <id> --dest <instancia>                          (agrega un MFE vacío a una instancia)
//
// - Un `<id>-bff` nuevo en --modules nace como BFF proxy (templates/bff-proxy) y un `<id>-web` nuevo como MFE vacío
//   (templates/mfe-web, listo para `knx:crud --out`); el shell de la instancia los conoce (proxy de Vite, Ingress, registro).
//
// - consume (default): copia los repos de aplicación y sigue dependiendo de las librerías publicadas del upstream
//   (`ui`, `auth-web`, `contracts`, `bff-kit`, configs) por versión; el upstream se actualiza con Dependabot.
// - fork: además copia y renombra las librerías (`ui`, `auth-web`, `platform`) para publicarlas bajo el scope nuevo.
// - Las cookies (`<prefijo>_sid`/`<prefijo>_csrf`) se configuran con `COOKIE_PREFIX` también en consume: `--cookie-prefix`
//   (default el nombre si es válido, si no `knx`) va al `.env.template`/ConfigMap de cada BFF y a la config del shell.
// - Los demás prefijos técnicos del runtime (`__KNX_ENV__`, GUC `knx.*`, `data-knx-*`) se conservan; `--tech-prefix`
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
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGINAL_BRAND as BRAND, resolveConfig } from './mfe/config.mjs';
import {
  detectAvailability,
  instanceAvailability,
  mergeAvailability,
  setPath,
  validateChoices,
} from './lib/choices.mjs';
import { readlineAsk, runWizard } from './lib/wizard.mjs';
import {
  APP_CSS,
  INGRESS,
  PACKAGE_JSON,
  REGISTRY,
  VITE_CONFIG,
  devPortOf,
  nextDevPort,
  wireShell,
} from './lib/shell-wiring.mjs';
import {
  APP_MODULES,
  CONFIG_OUT,
  PLATFORM_ROOT,
  isProxyOnly,
  isWebOnly,
} from './lib/instantiate-constants.mjs';
import {
  absoluteInputs,
  applyProxyFlags,
  parseArgs,
  resolveOptions,
} from './lib/instantiate-args.mjs';
import { findLeftovers, readTree } from './lib/instantiate-files.mjs';
import {
  assignDevPorts,
  proxyRepoOutput,
  repoOutput,
  webRepoOutput,
} from './lib/instantiate-repos.mjs';

export { APP_MODULES, LIB_MODULES, isProxyOnly, isWebOnly } from './lib/instantiate-constants.mjs';
export {
  applyProxyFlags,
  choicesFromArgs,
  parseArgs,
  resolveOptions,
} from './lib/instantiate-args.mjs';
export {
  findLeftovers,
  listSourceFiles,
  readTree,
  transformRepo,
} from './lib/instantiate-files.mjs';
export { assignDevPorts, proxyRepoOutput, webRepoOutput } from './lib/instantiate-repos.mjs';

// ---------------------------------------------------------------- orquestación

/** Repo origen y destino de un módulo. */
const isProxyRepo = (moduleId, ctx) => ctx.choices?.bffs?.[moduleId]?.mode === 'proxy';

function kindOf(moduleId) {
  if (APP_MODULES[moduleId]) return APP_MODULES[moduleId].kind;
  if (isProxyOnly(moduleId)) return 'bff';
  return isWebOnly(moduleId) ? 'mfe' : 'lib';
}

export function repoOf(moduleId, ctx) {
  return {
    module: moduleId,
    kind: kindOf(moduleId),
    proxy: isProxyRepo(moduleId, ctx),
    scaffold: isWebOnly(moduleId),
    source: join(ctx.source ?? '', `${BRAND}-${moduleId}`),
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

function readIf(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

/**
 * Instancia los repos. Devuelve `{ repos: [{ name, dir, files }], leftovers }`; con restos lanza un error (sin escribir).
 * `--dry-run` calcula y verifica sin escribir.
 */
export function instantiate(options) {
  const selected = options.selected ?? options.modules;
  const ctx = {
    ...options,
    newWebs: selected.filter(isWebOnly),
    devPorts: assignDevPorts(
      options.choices,
      selected,
      readIf(join(options.source ?? '', `${BRAND}-shell`, VITE_CONFIG)),
    ),
  };
  const repos = ctx.modules.map((m) => repoOf(m, ctx));
  for (const repo of repos) {
    if (!repo.proxy && !repo.scaffold && !existsSync(repo.source)) {
      throw new Error(`no existe el repo origen: ${repo.source}`);
    }
    if (!ctx.force && !ctx.dryRun && existsSync(repo.dir)) {
      throw new Error(
        `el destino ya existe: ${repo.dir} (usar --force para sobrescribir los archivos generados)`,
      );
    }
  }
  const planned = repos.map((repo) => ({ repo, output: repoOutput(repo, ctx) }));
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

/** Configuración (con elecciones) de la primera instancia que haya en `dest`: `{ config, dir }`. */
function findInstanceConfig(dest) {
  if (!existsSync(dest)) return undefined;
  return readdirSync(dest, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dest, e.name, CONFIG_OUT)))
    .map((e) => ({
      config: JSON.parse(readFileSync(join(dest, e.name, CONFIG_OUT), 'utf8')),
      dir: join(dest, e.name),
    }))
    .find((c) => c.config.choices);
}

/** Contexto de generación de un módulo nuevo (BFF proxy o MFE) a partir de la instancia existente. */
function instanceContext(args, found, module, choices) {
  const { module: _m, mode, modules, choices: _c, pending, ...configRaw } = found;
  const selected = [...new Set([...(modules ?? []), module])];
  const config = resolveConfig(configRaw);
  return {
    config,
    mode,
    selected,
    modules: selected,
    choices,
    pending,
    dest: resolve(args.dest),
    strict: Boolean(args.strict),
    force: Boolean(args.force),
    dryRun: Boolean(args.dryRun),
    git: !args.noGit,
    upstreamVersion: config.upstream?.version,
  };
}

/** Lee la instancia de `--dest` (o falla con un mensaje claro). */
function requireInstance(args) {
  const found = findInstanceConfig(resolve(args.dest));
  if (!found)
    throw new Error(
      `no hay ninguna instancia con ${CONFIG_OUT} (con elecciones) en ${resolve(args.dest)}`,
    );
  return found;
}

/** Valida las elecciones de la instancia con el módulo nuevo (lo ya instalado cuenta como disponible). */
function validateInstance(ctx, found, args, platformRoot) {
  const available =
    args.available ??
    mergeAvailability(
      detectAvailability({ platformRoot, source: dirname(platformRoot) }),
      instanceAvailability(found.config, { dest: ctx.dest }),
    );
  const verdict = validateChoices(ctx.choices, {
    modules: ctx.selected,
    available,
    allowPending: Boolean(args.allowPending),
    // Las rutas guardadas son relativas a los repos de la instancia; las nuevas ya vienen absolutas.
    exists: (p) => existsSync(isAbsolute(p) ? p : resolve(found.dir, p)),
  });
  if (verdict.errors.length > 0)
    throw new Error(`elecciones inválidas:\n  - ${verdict.errors.join('\n  - ')}`);
  return verdict;
}

/** Cablea en el shell de la instancia (en disco) los módulos nuevos. Devuelve las rutas cambiadas. */
function wireInstanceShell(ctx, modules) {
  const shellDir = join(ctx.dest, `${ctx.config.name}-shell`);
  if (!existsSync(shellDir)) return [];
  const texts = Object.fromEntries(
    [VITE_CONFIG, INGRESS, REGISTRY, APP_CSS, PACKAGE_JSON]
      .filter((rel) => existsSync(join(shellDir, rel)))
      .map((rel) => [rel, readFileSync(join(shellDir, rel), 'utf8')]),
  );
  const { files } = wireShell(texts, { ...modules, config: ctx.config });
  if (!ctx.dryRun)
    for (const [rel, text] of Object.entries(files)) writeFileSync(join(shellDir, rel), text);
  return Object.keys(files).map((rel) => `${ctx.config.name}-shell/${rel}`);
}

function writeChecked(repo, output, ctx) {
  if (!ctx.force && !ctx.dryRun && existsSync(repo.dir))
    throw new Error(`el destino ya existe: ${repo.dir} (usar --force)`);
  const leftovers = findLeftovers(output, { strict: ctx.strict, consume: ctx.mode === 'consume' });
  if (leftovers.length > 0) {
    throw new Error(
      `quedaron restos del nombre original (${leftovers.length}):\n  ${leftovers.join('\n  ')}`,
    );
  }
  if (!ctx.dryRun) writeRepo(repo, output, ctx);
}

/**
 * `--add-proxy-bff <id> --upstream <url> --dest <carpeta de la instancia>`: agrega a una instancia existente un BFF proxy
 * (`<name>-<id>-bff`) con la misma identidad y elecciones (leídas de `platform.config.json` de sus repos) y lo cablea en
 * el shell (proxy de Vite `DEV_PROXY_<ID>` con el puerto del `.env.template`, Ingress).
 */
export function addProxyBff(args, { platformRoot = PLATFORM_ROOT } = {}) {
  if (!args.dest || !args.upstream) throw new Error('--add-proxy-bff requiere --dest y --upstream');
  const id = args.addProxyBff.replace(/-bff$/, '');
  if (!/^[a-z][a-z0-9]*$/.test(id)) throw new Error(`id de módulo inválido: '${args.addProxyBff}'`);
  const found = requireInstance(args);
  const module = `${id}-bff`;
  let choices = setPath(found.config.choices, `bffs.${module}.mode`, 'proxy');
  choices = setPath(choices, `bffs.${module}.upstream`, args.upstream);
  choices = applyProxyFlags(choices, { ...args, upstreamUrl: undefined });
  const ctx = instanceContext(args, found.config, module, absoluteInputs(choices));
  const verdict = validateInstance(ctx, found, args, platformRoot);
  const vite = readIf(join(ctx.dest, `${ctx.config.name}-shell`, VITE_CONFIG));
  ctx.devPorts = { [module]: devPortOf(vite, id) ?? nextDevPort(vite) };
  const repo = repoOf(module, ctx);
  const output = proxyRepoOutput(repo, ctx);
  writeChecked(repo, output, ctx);
  const shell = wireInstanceShell(ctx, { bffs: [{ id, port: ctx.devPorts[module] }] });
  return {
    repo: { name: repo.name, dir: repo.dir, files: output.map((f) => f.rel) },
    shell,
    warnings: verdict.warnings,
  };
}

/**
 * `--add-web <id> --dest <carpeta de la instancia>`: agrega un MFE vacío (`<name>-<id>-web`, plantilla `mfe-web`) listo
 * para `knx:crud --out`, con la identidad de la instancia, y lo registra en el shell.
 */
export function addWeb(args, { platformRoot = PLATFORM_ROOT } = {}) {
  if (!args.dest) throw new Error('--add-web requiere --dest');
  const id = args.addWeb.replace(/-web$/, '');
  if (!/^[a-z][a-z0-9]*$/.test(id)) throw new Error(`id de módulo inválido: '${args.addWeb}'`);
  const found = requireInstance(args);
  const module = `${id}-web`;
  if (APP_MODULES[module])
    throw new Error(`${module} es un repo del ecosistema: elegirlo en --modules`);
  const ctx = instanceContext(args, found.config, module, found.config.choices);
  const verdict = validateInstance(ctx, found, args, platformRoot);
  const repo = repoOf(module, ctx);
  const output = webRepoOutput(repo, ctx);
  writeChecked(repo, output, ctx);
  const shell = wireInstanceShell(ctx, { webs: [id] });
  return {
    repo: { name: repo.name, dir: repo.dir, files: output.map((f) => f.rel) },
    shell,
    warnings: verdict.warnings,
  };
}

/** Pregunta lo que falta si no se pasó `--yes` (exige una terminal). */
async function completeArgs(args) {
  if (args.yes) return args;
  if (!process.stdin.isTTY)
    throw new Error(
      'modo no interactivo: pasar --yes y los flags (ver el encabezado de este script)',
    );
  const io = readlineAsk();
  try {
    return await runWizard(args, io.ask);
  } finally {
    io.close();
  }
}

function report(options, repos) {
  const prefix = options.dryRun ? '[dry-run] ' : '';
  for (const repo of repos)
    console.log(`${prefix}${repo.name}: ${repo.files.length} archivo(s) -> ${repo.dir}`);
  console.log(
    `${prefix}verificación de restos: OK (${options.strict ? 'estricta' : options.mode}).`,
  );
  if (options.dryRun) return;
  console.log(
    'Elecciones guardadas en platform.config.json (cambiarlas: pnpm knx:config <clave> <valor>); detalle en docs/decisiones-instalacion.md.',
  );
  console.log(
    'Siguiente paso en cada repo: pnpm install (se genera un lockfile nuevo) y crear el repositorio remoto.',
  );
  const dirOf = (module) => repos.find((r) => r.name === `${options.config.name}-${module}`)?.dir;
  for (const [id, bff] of Object.entries(options.choices?.bffs ?? {})) {
    if (bff.mode !== 'proxy' || !bff.openapi) continue;
    const module = id.replace(/-bff$/, '');
    const web = dirOf(`${module}-web`) ?? `<repo ${module}-web: pnpm knx:new --add-web ${module}>`;
    console.log(
      `Pantallas CRUD de ${id}: pnpm knx:crud --openapi ${bff.openapi} --module ${module} --resources all --out ${web} --proxy ${dirOf(id) ?? `<repo ${id}>`} (docs/guide/crud.md)`,
    );
  }
}

function reportAdded(parsed, { repo, shell, warnings }, next) {
  for (const w of warnings) console.warn(`AVISO: ${w}`);
  const prefix = parsed.dryRun ? '[dry-run] ' : '';
  console.log(`${prefix}${repo.name}: ${repo.files.length} archivo(s) -> ${repo.dir}`);
  for (const rel of shell)
    console.log(`${prefix}shell actualizado: ${rel} (commitear en el shell)`);
  console.log(next);
}

async function main() {
  try {
    const parsed = parseArgs(process.argv.slice(2));
    if (parsed.addProxyBff) {
      reportAdded(
        parsed,
        addProxyBff(parsed),
        'Siguiente: completar .env.template (issuer, secretos), generar las rutas con knx:crud --proxy y pnpm install.',
      );
      return;
    }
    if (parsed.addWeb) {
      reportAdded(
        parsed,
        addWeb(parsed),
        'Siguiente: pnpm knx:crud --openapi <url|archivo> --module <id> --resources all --out <este repo> y pnpm install.',
      );
      return;
    }
    const options = resolveOptions(await completeArgs(parsed));
    for (const warning of options.warnings) console.warn(`AVISO: ${warning}`);
    report(options, instantiate(options).repos);
  } catch (error) {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
