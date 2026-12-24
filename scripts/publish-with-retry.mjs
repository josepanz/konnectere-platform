#!/usr/bin/env node
// Publica a GitHub Packages con reintento y backoff exponencial y, si está habilitado, también a npmjs.
// Motivo del reintento: en el PRIMER release de un paquete nuevo, master/qa/develop publican a la vez y GitHub responde
// 409 (el paquete se está creando). Con reintento la segunda tentativa ya ve el paquete creado.
// Uso: publish-with-retry.mjs <dist-tag> [--recursive] [--attempts N] [--base-delay-ms N] [--npmjs-only]
//   --recursive   publica packages/* del workspace (`pnpm -r --filter "./packages/*" publish`).
//   --npmjs-only  no publica a GitHub Packages: solo sube a npmjs las versiones que falten (workflow manual).
// Los paquetes con "private": true no se publican (apps web/bff).
//
// npmjs (opcional): con PUBLISH_NPMJS=true y NPM_TOKEN, después de GitHub Packages publica la misma versión en
// https://registry.npmjs.org con acceso público y el mismo dist-tag. Es idempotente: una versión que ya está en npmjs
// se saltea. El package.json se reescribe solo durante la publicación (publishConfig) y se restaura después.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export const NPMJS_REGISTRY = 'https://registry.npmjs.org';
const RETRYABLE = /\b(409|429|500|502|503|504)\b|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up/i;
const ALREADY_PUBLISHED =
  /previously published versions|cannot publish over|You cannot publish over/i;

export function isRetryable(output) {
  return RETRYABLE.test(output);
}

export function backoffMs(attempt, baseMs) {
  return baseMs * 2 ** (attempt - 1);
}

export function parse(argv) {
  const opts = {
    tag: undefined,
    recursive: false,
    npmjsOnly: false,
    attempts: 5,
    baseDelayMs: 5000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--recursive') opts.recursive = true;
    else if (arg === '--npmjs-only') opts.npmjsOnly = true;
    else if (arg === '--attempts') opts.attempts = Number(argv[++i]);
    else if (arg === '--base-delay-ms') opts.baseDelayMs = Number(argv[++i]);
    else opts.tag ??= arg;
  }
  return opts;
}

/** Dist-tag de una versión: `beta`/`next` según el prerelease, `latest` si es estable. */
export function distTagFor(version) {
  const pre = /^\d+\.\d+\.\d+-([0-9A-Za-z-]+)/.exec(version)?.[1];
  return pre ?? 'latest';
}

/**
 * Paquetes que pueden ir a npmjs: solo los del kit (`@josepanz/konnectere-*`). Los módulos que una solución genera a
 * partir de konnectere (p. ej. un backoffice) se adaptan para esa solución y viven solo en GitHub Packages privado,
 * aunque alguien cargue NPM_TOKEN y PUBLISH_NPMJS en su repo.
 */
export const NPMJS_ALLOWED_NAME = /^@josepanz\/konnectere-[a-z0-9-]+$/;

export function npmjsAllowed(name) {
  return NPMJS_ALLOWED_NAME.test(name);
}

/** `true` si la publicación a npmjs está habilitada (PUBLISH_NPMJS=true y NPM_TOKEN presente). */
export function npmjsEnabled(env) {
  return env.PUBLISH_NPMJS?.trim().toLowerCase() === 'true' && Boolean(env.NPM_TOKEN);
}

/** Scope de un nombre de paquete (`@josepanz/x` -> `@josepanz`), o `undefined` si no tiene. */
export function scopeOf(name) {
  return name.startsWith('@') ? name.split('/')[0] : undefined;
}

/**
 * package.json para publicar en npmjs: mismo contenido con `publishConfig` público hacia npmjs. Incluye el registro del
 * scope porque el `.npmrc` mapea `@josepanz` a GitHub Packages y ese mapeo gana sobre `registry`.
 */
export function withNpmjsPublishConfig(pkg) {
  const scope = scopeOf(pkg.name);
  return {
    ...pkg,
    publishConfig: {
      registry: `${NPMJS_REGISTRY}/`,
      ...(scope ? { [`${scope}:registry`]: `${NPMJS_REGISTRY}/` } : {}),
      access: 'public',
    },
  };
}

/**
 * `.npmrc` de usuario temporal para npmjs. pnpm ignora las credenciales que llegan por variables `npm_config_*` y las
 * del `.npmrc` del repo: solo usa las del `.npmrc` de usuario. El archivo guarda la referencia `${NPM_TOKEN}` (pnpm la
 * expande al leerlo), nunca el valor del token.
 */
export function npmjsUserConfig(name) {
  const scope = scopeOf(name);
  return [
    `registry=${NPMJS_REGISTRY}/`,
    ...(scope ? [`${scope}:registry=${NPMJS_REGISTRY}/`] : []),
    // eslint-disable-next-line no-template-curly-in-string -- referencia literal que pnpm expande, no un template de JS
    '//registry.npmjs.org/:_authToken=${NPM_TOKEN}',
    '',
  ].join('\n');
}

/** Entorno del proceso que publica en npmjs: el `.npmrc` de usuario temporal y el registro del scope en npmjs. */
export function npmjsEnv(env, name, userConfigPath) {
  const scope = scopeOf(name);
  return {
    ...env,
    NPM_CONFIG_USERCONFIG: userConfigPath,
    ...(scope ? { [`npm_config_${scope}:registry`]: `${NPMJS_REGISTRY}/` } : {}),
  };
}

function publishArgs(opts) {
  const base = ['publish', '--no-git-checks', '--tag', opts.tag];
  return opts.recursive ? ['-r', '--filter', './packages/*', ...base] : base;
}

function run(cmd, args, options = {}) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- herramienta de CLI de desarrollo/CI (pnpm/npm): se resuelve por PATH a propósito (runner o equipo del dev), no se ejecuta entrada externa
  return spawnSync(cmd, args, {
    encoding: 'utf8',
    shell: process.platform === 'win32',
    ...options,
  });
}

async function withRetry(label, opts, attemptFn) {
  for (let attempt = 1; attempt <= opts.attempts; attempt += 1) {
    const result = attemptFn();
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    if (result.status === 0) return 0;
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    // Reintento idempotente: un paquete ya publicado en una tentativa anterior no es un error.
    if (ALREADY_PUBLISHED.test(output) && attempt > 1) return 0;
    if (attempt === opts.attempts || !isRetryable(output)) return result.status ?? 1;
    const wait = backoffMs(attempt, opts.baseDelayMs);
    console.warn(`${label} falló (intento ${attempt}/${opts.attempts}); reintento en ${wait} ms`);
    await sleep(wait);
  }
  return 1;
}

/** Directorios a publicar: el cwd, o packages/* del workspace con --recursive. Omite los private. */
function packageDirs(recursive) {
  const dirs = recursive
    ? readdirSync('packages', { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => resolve('packages', d.name))
    : [process.cwd()];
  return dirs.filter((dir) => {
    const file = join(dir, 'package.json');
    return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).private !== true;
  });
}

function onNpmjs(name, version, env) {
  const res = run('npm', ['view', `${name}@${version}`, 'version', '--registry', NPMJS_REGISTRY], {
    env,
  });
  return res.status === 0 && res.stdout.trim() === version;
}

async function publishNpmjs(opts) {
  const tmp = mkdtempSync(join(tmpdir(), 'npmjs-'));
  try {
    return await publishNpmjsIn(opts, tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function publishNpmjsIn(opts, tmp) {
  const dirs = packageDirs(opts.recursive);
  const denied = dirs
    .map((dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name)
    .filter((name) => !npmjsAllowed(name));
  if (denied.length > 0) {
    console.error(
      `npmjs solo publica paquetes del kit (@josepanz/konnectere-*); no se publica: ${denied.join(', ')}. ` +
        'Los módulos de una solución quedan en GitHub Packages privado.',
    );
    return 2;
  }
  for (const dir of dirs) {
    const file = join(dir, 'package.json');
    const original = readFileSync(file, 'utf8');
    const pkg = JSON.parse(original);
    const userConfig = join(tmp, '.npmrc');
    writeFileSync(userConfig, npmjsUserConfig(pkg.name));
    const env = npmjsEnv(process.env, pkg.name, userConfig);
    const tag = opts.tag ?? distTagFor(pkg.version);
    if (onNpmjs(pkg.name, pkg.version, env)) {
      console.log(`npmjs: ${pkg.name}@${pkg.version} ya está publicado, se saltea.`);
      continue;
    }
    writeFileSync(file, `${JSON.stringify(withNpmjsPublishConfig(pkg), null, 2)}\n`);
    try {
      const status = await withRetry(`npmjs ${pkg.name}`, opts, () =>
        run(
          'pnpm',
          [
            'publish',
            '--no-git-checks',
            '--tag',
            tag,
            '--access',
            'public',
            '--registry',
            NPMJS_REGISTRY,
          ],
          { cwd: dir, env },
        ),
      );
      if (status !== 0) return status;
      console.log(`npmjs: publicado ${pkg.name}@${pkg.version} (${tag}).`);
    } finally {
      writeFileSync(file, original);
    }
  }
  return 0;
}

async function main() {
  const opts = parse(process.argv.slice(2));
  if (!opts.tag && !opts.npmjsOnly) {
    console.error('Uso: publish-with-retry.mjs <dist-tag> [--recursive] [--npmjs-only]');
    process.exit(2);
  }
  if (!opts.recursive && JSON.parse(readFileSync('package.json', 'utf8')).private === true) {
    console.log('package.json es private: no se publica.');
    return;
  }
  if (!opts.npmjsOnly) {
    const status = await withRetry('Publicación', opts, () => run('pnpm', publishArgs(opts)));
    if (status !== 0) process.exit(status);
  }
  if (!npmjsEnabled(process.env)) {
    if (opts.npmjsOnly) {
      console.error('--npmjs-only requiere PUBLISH_NPMJS=true y NPM_TOKEN.');
      process.exit(2);
    }
    console.log('npmjs deshabilitado (PUBLISH_NPMJS != true o sin NPM_TOKEN).');
    return;
  }
  const status = await publishNpmjs(opts);
  if (status !== 0) process.exit(status);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
