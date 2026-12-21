#!/usr/bin/env node
// `pnpm knx:config <clave> <valor>` — cambia una elección de instalación en un repo ya instanciado.
//   pnpm knx:config identity.providers local,guardian
//   pnpm knx:config bffs.crm-bff.m2m.mode client-credentials
//   pnpm knx:config deploy k8s,allinone [--allow-pending] [--dir <repo>] [--dry-run]
// Reescribe `platform.config.json`, el bloque administrado de `.env.template`, el ConfigMap de auth-bff y el documento
// `docs/decisiones-instalacion.md` de forma idempotente. Sin argumentos muestra las elecciones actuales.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authEnv,
  detectAvailability,
  instanceAvailability,
  mergeAvailability,
  patchConfigMap,
  proxyEnv,
  renderDecisions,
  renderEnvTemplate,
  setPath,
  validateChoices,
  withDefaultPermissionsModule,
} from './lib/choices.mjs';

const PLATFORM_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = 'platform.config.json';

function readConfigFile(dir) {
  for (const file of [CONFIG, `${['konne', 'ctere'].join('')}.config.json`]) {
    const path = join(dir, file);
    if (existsSync(path)) return { path, config: JSON.parse(readFileSync(path, 'utf8')) };
  }
  throw new Error(`no hay ${CONFIG} en ${dir} (¿es un repo creado con knx:new?)`);
}

const isUrl = (text) => /^https?:\/\//i.test(String(text));

/** Rutas de insumos de unas elecciones: `brand.tokens` y `bffs.<id>.openapi` (las que no son URL). */
function inputPaths(choices) {
  return [
    choices?.brand?.tokens,
    ...Object.values(choices?.bffs ?? {}).map((b) => b.openapi),
  ].filter((p) => p && !isUrl(p));
}

/**
 * Una ruta de insumo nueva (relativa al directorio actual o al repo) → relativa al repo, como las guarda knx:new.
 * Si no existe en ningún lado se deja tal cual (la validación la rechaza).
 */
function inputRelativeToRepo(dir, value, cwd) {
  if (!value || isUrl(value)) return value;
  const fromCwd = resolve(cwd, String(value));
  const abs = existsSync(fromCwd) ? fromCwd : resolve(dir, String(value));
  if (!existsSync(abs)) return value;
  return relative(dir, abs).split(sep).join('/');
}

const INPUT_KEY = /^(?:brand\.tokens|bffs\.[^.]+\.openapi)$/;

/**
 * Disponibilidad de las piezas: lo que se detecta en platform y los repos de origen (carpeta padre de platform) más lo
 * que la instancia ya tiene instalado (sus elecciones sin `pending`, el preset guardian del auth-bff hermano).
 */
export function availabilityFor(dir, config, platformRoot = PLATFORM_ROOT) {
  return mergeAvailability(
    detectAvailability({ platformRoot, source: dirname(platformRoot) }),
    instanceAvailability(config, { dest: dirname(dir) }),
  );
}

/** `.env.template` (y ConfigMap de auth-bff) del repo con el bloque administrado regenerado. */
function envFiles(dir, config, choices) {
  const read = (rel) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), 'utf8') : '');
  const files = [];
  if (config.module === 'auth-bff') {
    const env = authEnv(choices);
    files.push({ rel: '.env.template', content: renderEnvTemplate(read('.env.template'), env) });
    if (existsSync(join(dir, 'k8s/base/configmap.yaml'))) {
      files.push({
        rel: 'k8s/base/configmap.yaml',
        content: patchConfigMap(
          read('k8s/base/configmap.yaml'),
          env.config.filter(([k]) => k !== 'PERMISSIONS_MAP'),
        ),
      });
    }
  }
  const bff = choices.bffs[config.module];
  if (bff?.mode === 'proxy')
    files.push({
      rel: '.env.template',
      content: renderEnvTemplate(read('.env.template'), proxyEnv(bff, choices, config.module)),
    });
  return files;
}

/** Aplica un cambio. Devuelve { config, files: [{ rel, content }], warnings }. Sin efectos en disco. */
export function applyConfigChange(
  dir,
  key,
  value,
  { available, allowPending = false, cwd = process.cwd(), platformRoot = PLATFORM_ROOT } = {},
) {
  const { config } = readConfigFile(dir);
  if (!config.choices)
    throw new Error(`${CONFIG} no tiene elecciones (choices): repo anterior a knx:new con wizard`);
  const stored = INPUT_KEY.test(key) ? inputRelativeToRepo(dir, value, cwd) : value;
  const choices = withDefaultPermissionsModule(setPath(config.choices, key, stored), config.name);
  const modules = config.modules ?? [];
  // Las rutas de insumos que no cambian en este comando no se revalidan (pueden ser de otra máquina).
  const unchanged = new Set(inputPaths(config.choices));
  const verdict = validateChoices(choices, {
    modules,
    available: available ?? availabilityFor(dir, config, platformRoot),
    allowPending,
    exists: (p) => unchanged.has(p) || existsSync(isAbsolute(p) ? p : resolve(dir, p)),
  });
  if (verdict.errors.length > 0)
    throw new Error(`cambio inválido:\n  - ${verdict.errors.join('\n  - ')}`);
  const { pending: _previous, ...rest } = config;
  const next = {
    ...rest,
    choices,
    ...(verdict.pending.length ? { pending: verdict.pending } : {}),
  };
  const files = [{ rel: CONFIG, content: `${JSON.stringify(next, null, 2)}\n` }];
  files.push({
    rel: 'docs/decisiones-instalacion.md',
    content: renderDecisions(choices, { name: config.name, mode: config.mode ?? 'consume' }),
  });
  files.push(...envFiles(dir, config, choices));
  return { config: next, files, warnings: verdict.warnings };
}

function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => argv.includes(name);
  const dirIndex = argv.indexOf('--dir');
  const dir = resolve(dirIndex === -1 ? '.' : argv[dirIndex + 1]);
  const positional = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--dir');
  try {
    if (positional.length === 0) {
      console.log(JSON.stringify(readConfigFile(dir).config.choices, null, 2));
      return;
    }
    if (positional.length !== 2)
      throw new Error(
        'uso: knx:config <clave> <valor> [--allow-pending] [--dir <repo>] [--dry-run]',
      );
    const { files, warnings } = applyConfigChange(dir, positional[0], positional[1], {
      allowPending: flag('--allow-pending'),
    });
    for (const w of warnings) console.warn(`AVISO: ${w}`);
    for (const f of files) {
      if (!flag('--dry-run')) {
        mkdirSync(dirname(join(dir, f.rel)), { recursive: true });
        writeFileSync(join(dir, f.rel), f.content);
      }
      console.log(`${flag('--dry-run') ? '[dry-run] ' : ''}actualizado: ${f.rel}`);
    }
  } catch (error) {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
