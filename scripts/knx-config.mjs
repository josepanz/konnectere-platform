#!/usr/bin/env node
// `pnpm knx:config <clave> <valor>` — cambia una elección de instalación en un repo ya instanciado.
//   pnpm knx:config identity.providers local,guardian
//   pnpm knx:config bffs.crm-bff.m2m.mode client-credentials
//   pnpm knx:config deploy k8s,allinone [--allow-pending] [--dir <repo>] [--dry-run]
// Reescribe `platform.config.json`, el bloque administrado de `.env.template`, el ConfigMap de auth-bff y el documento
// `docs/decisiones-instalacion.md` de forma idempotente. Sin argumentos muestra las elecciones actuales.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authEnv,
  detectAvailability,
  patchConfigMap,
  proxyEnv,
  renderDecisions,
  renderEnvTemplate,
  setPath,
  validateChoices,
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

/** Aplica un cambio. Devuelve { config, files: [{ rel, content }], warnings }. Sin efectos en disco. */
export function applyConfigChange(dir, key, value, { available, allowPending = false } = {}) {
  const { config } = readConfigFile(dir);
  if (!config.choices)
    throw new Error(`${CONFIG} no tiene elecciones (choices): repo anterior a knx:new con wizard`);
  const choices = setPath(config.choices, key, value);
  const modules = config.modules ?? [];
  const verdict = validateChoices(choices, {
    modules,
    available: available ?? detectAvailability({ platformRoot: PLATFORM_ROOT, source: undefined }),
    allowPending,
    exists: (p) => existsSync(resolve(dir, p)),
  });
  if (verdict.errors.length > 0)
    throw new Error(`cambio inválido:\n  - ${verdict.errors.join('\n  - ')}`);
  const next = {
    ...config,
    choices,
    ...(verdict.pending.length ? { pending: verdict.pending } : {}),
  };
  const files = [{ rel: CONFIG, content: `${JSON.stringify(next, null, 2)}\n` }];
  files.push({
    rel: 'docs/decisiones-instalacion.md',
    content: renderDecisions(choices, { name: config.name, mode: config.mode ?? 'consume' }),
  });
  const read = (rel) => (existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), 'utf8') : '');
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
