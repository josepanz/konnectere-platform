#!/usr/bin/env node
// Crea o actualiza los rulesets de templates/github/rulesets/*.json en cada repo vía `gh api`.
// Uso: node scripts/apply-rulesets.mjs <repo...|--all> [--dry-run]
// El plan Free de GitHub rechaza los rulesets en repos privados (HTTP 403): se informa y se sale con 0.
// Cuando pases a Pro: node scripts/apply-rulesets.mjs --all
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRepoArgs } from './lib/repos.mjs';

const rulesetsDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'templates',
  'github',
  'rulesets',
);

export function loadRulesets(dir = rulesetsDir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
}

/** Interpreta un error de `gh api`: plan (403 por plan), otro. */
export function classifyError(output) {
  if (/HTTP 403|upgrade|not available|Upgrade to GitHub Pro/i.test(output)) return 'plan';
  return 'other';
}

export function gh(args, input) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- herramienta de CLI de desarrollo/CI (gh): se resuelve por PATH a propósito (runner o equipo del dev), no se ejecuta entrada externa
  const res = spawnSync('gh', args, { encoding: 'utf8', input });
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

const PLAN_MSG =
  'El plan actual no permite rulesets en este repo (HTTP 403: requiere GitHub Pro/Team o repo público). No se aplicó nada.';

const firstLine = (out) => out.trim().split('\n')[0];

/** Rulesets existentes del repo por nombre -> id. Devuelve { existing } o { skip, failed } si no se pudo listar. */
export function listExisting(repo, run = gh, dryRun = false) {
  const list = run(['api', `repos/${repo}/rulesets`, '--paginate']);
  if (list.status === 0)
    return { existing: new Map(JSON.parse(list.out).map((r) => [r.name, r.id])) };
  if (dryRun) {
    // Consulta de sólo lectura: si falla, el plan se muestra como creación (POST) y se avisa.
    console.log(`  (dry-run) no se pudieron consultar los rulesets existentes: se asume POST`);
    return { existing: new Map() };
  }
  if (classifyError(list.out) === 'plan') {
    console.log(`  ${PLAN_MSG}`);
    return { skip: true, failed: 0 };
  }
  console.log(`  ERROR listando rulesets: ${firstLine(list.out)}`);
  return { skip: true, failed: 1 };
}

function printDryRun(repo, ruleset, id) {
  const { method, path } = requestFor(repo, id);
  console.log(
    `  [dry-run] ${method} ${path}  (${ruleset.name}, ${ruleset.conditions.ref_name.include.join(',')})`,
  );
}

const requestFor = (repo, id) => ({
  method: id ? 'PUT' : 'POST',
  path: id ? `repos/${repo}/rulesets/${id}` : `repos/${repo}/rulesets`,
});

/** Crea o actualiza un ruleset. Devuelve 'ok' | 'failed' | 'plan' (el plan no los permite: se corta el repo). */
function applyRuleset(repo, ruleset, id, { run, dryRun }) {
  if (dryRun) {
    printDryRun(repo, ruleset, id);
    return 'ok';
  }
  const { method, path } = requestFor(repo, id);
  const res = run(['api', '-X', method, path, '--input', '-'], JSON.stringify(ruleset));
  if (res.status === 0) {
    console.log(`  ok: ${ruleset.name} (${id ? 'actualizado' : 'creado'})`);
    return 'ok';
  }
  if (classifyError(res.out) === 'plan') {
    console.log('  El plan actual no permite rulesets en este repo (HTTP 403). No se aplicó nada.');
    return 'plan';
  }
  console.log(`  ERROR ${ruleset.name}: ${firstLine(res.out)}`);
  return 'failed';
}

/** Aplica todos los rulesets a un repo. Devuelve la cantidad de fallos. */
export function processRepo(repo, rulesets, dryRun, run = gh) {
  console.log(`== ${repo}`);
  // También en dry-run se lista (GET, sólo lectura) para mostrar PUT si el ruleset ya existe.
  const listed = listExisting(repo, run, dryRun);
  if (listed.skip) return listed.failed;
  const existing = listed.existing;
  let failures = 0;
  for (const ruleset of rulesets) {
    const id = existing.get(ruleset.name);
    const result = applyRuleset(repo, ruleset, id, { run, dryRun });
    if (result === 'plan') break;
    if (result === 'failed') failures += 1;
  }
  return failures;
}

function main() {
  const { dryRun, repos } = readRepoArgs(
    process.argv.slice(2),
    'Uso: apply-rulesets.mjs <repo...|--all> [--dry-run]',
  );
  const rulesets = loadRulesets();
  const failures = repos.reduce((sum, repo) => sum + processRepo(repo, rulesets, dryRun), 0);
  if (failures > 0) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
