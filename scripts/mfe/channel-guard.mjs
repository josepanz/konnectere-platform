#!/usr/bin/env node
// Guarda de canal (shell, ADR 0015). En un PR hacia qa o master falla si cambia una dependencia <aliasScope>/*-web a una
// versión de otro canal: qa sólo acepta estables y `-next.N`; master sólo estables. Compara package.json del PR contra
// el de la rama destino, así que lo que ya estaba en el destino no se reporta.
// Uso: node scripts/mfe/channel-guard.mjs --base origin/<rama destino> [--head <ruta package.json>]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, loadConfig, mfeAliasPattern, resolveConfig } from './config.mjs';
import { installedVersion } from './lib.mjs';

/** Canales de versión aceptados por rama destino (`latest` = sin prerrelease). Develop acepta todo. */
export const ALLOWED_CHANNELS = { qa: ['latest', 'next'], master: ['latest'] };

/** Canal de una versión: sin prerrelease = latest; si no, el primer identificador de la prerrelease. */
export function versionChannel(version) {
  const dash = version.indexOf('-');
  if (dash === -1) return 'latest';
  return version.slice(dash + 1).split('.')[0];
}

function mfeSpecs(packageJson, config) {
  const mfeDep = mfeAliasPattern(config);
  const all = { ...packageJson?.devDependencies, ...packageJson?.dependencies };
  return Object.fromEntries(Object.entries(all).filter(([alias]) => mfeDep.test(alias)));
}

/** Dependencias MFE que el PR cambió y cuyo canal no admite la rama destino. `[]` = todo bien. */
export function findViolations({ target, base, head, config = resolveConfig(DEFAULT_CONFIG) }) {
  const allowed = ALLOWED_CHANNELS[target];
  if (!allowed) return [];
  const before = mfeSpecs(base, config);
  const violations = [];
  for (const [alias, spec] of Object.entries(mfeSpecs(head, config))) {
    if (before[alias] === spec) continue;
    const version = installedVersion(spec);
    if (!version) continue;
    const channel = versionChannel(version);
    if (!allowed.includes(channel)) violations.push({ alias, version, channel, target, allowed });
  }
  return violations;
}

export function describeViolation(v) {
  return `${v.alias}@${v.version} es del canal '${v.channel}' y ${v.target} sólo acepta ${v.allowed.join(' o ')}.`;
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function main() {
  const base = arg('--base');
  if (!base) throw new Error('uso: channel-guard.mjs --base origin/<rama> [--head package.json]');
  const target = base.replace(/^origin\//, '');
  if (!ALLOWED_CHANNELS[target]) {
    console.log(`[channel-guard] ${target} no tiene restricción de canal.`);
    return;
  }
  const show = spawnSync('git', ['show', `${base}:package.json`], { encoding: 'utf8' });
  if (show.status !== 0) throw new Error(`no se pudo leer package.json de ${base}`);
  const head = JSON.parse(readFileSync(arg('--head') ?? 'package.json', 'utf8'));
  const violations = findViolations({
    target,
    base: JSON.parse(show.stdout),
    head,
    config: loadConfig(),
  });
  if (violations.length === 0) {
    console.log(`[channel-guard] OK: ningún MFE cambia a un canal no permitido en ${target}.`);
    return;
  }
  violations.forEach((v) => console.error(`[channel-guard] ERROR: ${describeViolation(v)}`));
  console.error(
    '[channel-guard] Promové con el workflow `MFE promote` (conserva package.json, lock y CHANGELOG del destino).',
  );
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[channel-guard] ERROR: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
