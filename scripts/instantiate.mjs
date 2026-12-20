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
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGINAL_BRAND as BRAND, resolveConfig } from './mfe/config.mjs';
import {
  detectAvailability,
  proxyEnv,
  renderDecisions,
  renderEnvTemplate,
  setPath,
  validateChoices,
} from './lib/choices.mjs';
import { readlineAsk, runWizard } from './lib/wizard.mjs';
import { planSync } from './sync-templates.mjs';
import {
  APP_MODULES,
  CONFIG_OUT,
  INITIAL_VERSION,
  PLATFORM_ROOT,
  isProxyOnly,
} from './lib/instantiate-constants.mjs';
import { applyProxyFlags, parseArgs, resolveOptions } from './lib/instantiate-args.mjs';
import {
  configFile,
  findLeftovers,
  listSourceFiles,
  readTree,
  transformPackageJson,
  transformRepo,
} from './lib/instantiate-files.mjs';

export { APP_MODULES, LIB_MODULES, isProxyOnly } from './lib/instantiate-constants.mjs';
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

// ---------------------------------------------------------------- orquestación

/** Repo origen y destino de un módulo. */
const isProxyRepo = (moduleId, ctx) => ctx.choices?.bffs?.[moduleId]?.mode === 'proxy';

export function repoOf(moduleId, ctx) {
  const kind = APP_MODULES[moduleId]?.kind ?? (isProxyOnly(moduleId) ? 'bff' : 'lib');
  return {
    module: moduleId,
    kind,
    proxy: isProxyRepo(moduleId, ctx),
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

/** Repo de un BFF proxy: esqueleto de `templates/bff-proxy` + plantillas de repo (CI, k8s, docs), sin copiar nada del origen. */
export function proxyRepoOutput(repo, ctx) {
  const apiModule = repo.module.replace(/-bff$/, '');
  const { files } = planSync({
    target: repo.dir,
    kind: 'bff',
    name: repo.name,
    module: apiModule,
    proxy: true,
    virtual: true,
    config: ctx.config,
  });
  const output = files.map(({ rel, content }) => ({
    rel,
    data: Buffer.from(content, 'utf8'),
    binary: false,
  }));
  const pkg = output.find((f) => f.rel === 'package.json');
  if (pkg) {
    const fixed = JSON.parse(
      transformPackageJson(pkg.data.toString('utf8'), { ...ctx, removedAliases: new Set() }, repo),
    );
    fixed.version = INITIAL_VERSION;
    pkg.data = Buffer.from(`${JSON.stringify(fixed, null, 2)}\n`);
  }
  const bff = ctx.choices.bffs[repo.module];
  output.push(
    {
      rel: '.env.template',
      data: Buffer.from(renderEnvTemplate('', proxyEnv(bff, ctx.choices, repo.module))),
      binary: false,
    },
    ...configAndDocs(output, repo, ctx),
  );
  return output;
}

function configAndDocs(output, repo, ctx) {
  const data = (text) => Buffer.from(text, 'utf8');
  return [
    {
      rel: CONFIG_OUT,
      data: data(`${JSON.stringify(configFile(ctx, repo.module), null, 2)}\n`),
      binary: false,
    },
    {
      rel: 'docs/decisiones-instalacion.md',
      data: data(renderDecisions(ctx.choices, { name: ctx.config.name, mode: ctx.mode })),
      binary: false,
    },
    {
      rel: 'CHANGELOG.md',
      data: data('# Changelog\n\nLas versiones y notas las genera semantic-release.\n'),
      binary: false,
    },
  ];
}

/**
 * Instancia los repos. Devuelve `{ repos: [{ name, dir, files }], leftovers }`; con restos lanza un error (sin escribir).
 * `--dry-run` calcula y verifica sin escribir.
 */
export function instantiate(options) {
  const ctx = options;
  const repos = ctx.modules.map((m) => repoOf(m, ctx));
  for (const repo of repos) {
    if (!repo.proxy && !existsSync(repo.source)) {
      throw new Error(`no existe el repo origen: ${repo.source}`);
    }
    if (!ctx.force && !ctx.dryRun && existsSync(repo.dir)) {
      throw new Error(
        `el destino ya existe: ${repo.dir} (usar --force para sobrescribir los archivos generados)`,
      );
    }
  }
  const planned = repos.map((repo) => {
    if (repo.proxy) return { repo, output: proxyRepoOutput(repo, ctx) };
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

/** Configuración (con elecciones) de la primera instancia que haya en `dest`. */
function findInstanceConfig(dest) {
  if (!existsSync(dest)) return undefined;
  return readdirSync(dest, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dest, e.name, CONFIG_OUT)))
    .map((e) => JSON.parse(readFileSync(join(dest, e.name, CONFIG_OUT), 'utf8')))
    .find((c) => c.choices);
}

/** Contexto de generación de un BFF proxy nuevo a partir de la instancia existente. */
function proxyContext(args, found, module) {
  const { module: _m, mode, modules, choices: previous, pending, ...configRaw } = found;
  let choices = setPath(previous, `bffs.${module}.mode`, 'proxy');
  choices = setPath(choices, `bffs.${module}.upstream`, args.upstream);
  choices = applyProxyFlags(choices, { ...args, upstreamUrl: undefined });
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

/**
 * `--add-proxy-bff <id> --upstream <url> --dest <carpeta de la instancia>`: agrega a una instancia existente un BFF proxy
 * (`<name>-<id>-bff`) con la misma identidad y elecciones (leídas de `platform.config.json` de sus repos).
 */
export function addProxyBff(args, { platformRoot = PLATFORM_ROOT } = {}) {
  if (!args.dest || !args.upstream) throw new Error('--add-proxy-bff requiere --dest y --upstream');
  const id = args.addProxyBff.replace(/-bff$/, '');
  if (!/^[a-z][a-z0-9]*$/.test(id)) throw new Error(`id de módulo inválido: '${args.addProxyBff}'`);
  const found = findInstanceConfig(resolve(args.dest));
  if (!found)
    throw new Error(
      `no hay ninguna instancia con ${CONFIG_OUT} (con elecciones) en ${resolve(args.dest)}`,
    );
  const module = `${id}-bff`;
  const ctx = proxyContext(args, found, module);
  const verdict = validateChoices(ctx.choices, {
    modules: ctx.selected,
    available:
      args.available ?? detectAvailability({ platformRoot, source: dirname(platformRoot) }),
    allowPending: Boolean(args.allowPending),
  });
  if (verdict.errors.length > 0)
    throw new Error(`elecciones inválidas:\n  - ${verdict.errors.join('\n  - ')}`);
  const repo = repoOf(module, ctx);
  if (!ctx.force && !ctx.dryRun && existsSync(repo.dir))
    throw new Error(`el destino ya existe: ${repo.dir} (usar --force)`);
  const output = proxyRepoOutput(repo, ctx);
  const leftovers = findLeftovers(output, { strict: ctx.strict, consume: ctx.mode === 'consume' });
  if (leftovers.length > 0) {
    throw new Error(
      `quedaron restos del nombre original (${leftovers.length}):\n  ${leftovers.join('\n  ')}`,
    );
  }
  if (!ctx.dryRun) writeRepo(repo, output, ctx);
  return {
    repo: { name: repo.name, dir: repo.dir, files: output.map((f) => f.rel) },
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
  for (const [id, bff] of Object.entries(options.choices?.bffs ?? {})) {
    if (bff.mode !== 'proxy' || !bff.openapi) continue;
    const module = id.replace(/-bff$/, '');
    console.log(
      `Pantallas CRUD de ${id}: pnpm knx:crud --openapi ${bff.openapi} --module ${module} --resources all --out <repo ${module}-web> --proxy <repo ${id}> (docs/guide/crud.md)`,
    );
  }
}

async function main() {
  try {
    const parsed = parseArgs(process.argv.slice(2));
    if (parsed.addProxyBff) {
      const { repo, warnings } = addProxyBff(parsed);
      for (const w of warnings) console.warn(`AVISO: ${w}`);
      console.log(
        `${parsed.dryRun ? '[dry-run] ' : ''}${repo.name}: ${repo.files.length} archivo(s) -> ${repo.dir}`,
      );
      console.log(
        'Siguiente: completar .env.template (issuer, secretos), editar proxy-routes.yaml y pnpm install.',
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
