#!/usr/bin/env node
// Crea o actualiza los rulesets de templates/github/rulesets/*.json en cada repo vía `gh api`.
// Uso: node scripts/apply-rulesets.mjs <repo...|--all> [--dry-run]
// El plan Free de GitHub rechaza los rulesets en repos privados (HTTP 403): se informa y se sale con 0.
// Cuando pases a Pro: node scripts/apply-rulesets.mjs --all
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRepos } from './lib/repos.mjs';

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

function gh(args, input) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- herramienta de CLI de desarrollo/CI (gh): se resuelve por PATH a propósito (runner o equipo del dev), no se ejecuta entrada externa
  const res = spawnSync('gh', args, { encoding: 'utf8', input });
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const repos = resolveRepos(
    argv.filter((a) => !a.startsWith('--')),
    argv.includes('--all'),
  );
  if (repos.length === 0) {
    console.error('Uso: apply-rulesets.mjs <repo...|--all> [--dry-run]');
    process.exit(2);
  }
  const rulesets = loadRulesets();
  let failures = 0;
  for (const repo of repos) {
    console.log(`== ${repo}`);
    let existing = new Map();
    if (!dryRun) {
      const list = gh(['api', `repos/${repo}/rulesets`, '--paginate']);
      if (list.status !== 0) {
        if (classifyError(list.out) === 'plan') {
          console.log(
            '  El plan actual no permite rulesets en este repo (HTTP 403: requiere GitHub Pro/Team o repo público). No se aplicó nada.',
          );
          continue;
        }
        failures += 1;
        console.log(`  ERROR listando rulesets: ${list.out.trim().split('\n')[0]}`);
        continue;
      }
      existing = new Map(JSON.parse(list.out).map((r) => [r.name, r.id]));
    }
    for (const ruleset of rulesets) {
      const id = existing.get(ruleset.name);
      const method = id ? 'PUT' : 'POST';
      const path = id ? `repos/${repo}/rulesets/${id}` : `repos/${repo}/rulesets`;
      if (dryRun) {
        console.log(
          `  [dry-run] ${method} ${path}  (${ruleset.name}, ${ruleset.conditions.ref_name.include.join(',')})`,
        );
        continue;
      }
      const res = gh(['api', '-X', method, path, '--input', '-'], JSON.stringify(ruleset));
      if (res.status === 0) console.log(`  ok: ${ruleset.name} (${id ? 'actualizado' : 'creado'})`);
      else if (classifyError(res.out) === 'plan') {
        console.log(
          '  El plan actual no permite rulesets en este repo (HTTP 403). No se aplicó nada.',
        );
        break;
      } else {
        failures += 1;
        console.log(`  ERROR ${ruleset.name}: ${res.out.trim().split('\n')[0]}`);
      }
    }
  }
  if (failures > 0) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
