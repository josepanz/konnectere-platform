#!/usr/bin/env node
// Habilita por API en cada repo: vulnerability alerts, automated security fixes, Actions, y deja el repo en
// "sólo merge commit" con borrado de rama al mergear.
// Uso: node scripts/enable-security-features.mjs <repo...|--all> [--dry-run]
//   <repo> = nombre (owner josepanz) u owner/repo. Requiere `gh` autenticado con permisos de admin del repo.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRepos } from './lib/repos.mjs';

/** Llamadas `gh api` (argumentos) que se hacen sobre un repo `owner/repo`. */
export function planFor(fullName) {
  const base = `repos/${fullName}`;
  return [
    { label: 'vulnerability alerts', args: ['api', '-X', 'PUT', `${base}/vulnerability-alerts`] },
    {
      label: 'automated security fixes',
      args: ['api', '-X', 'PUT', `${base}/automated-security-fixes`],
    },
    {
      label: 'Actions habilitadas',
      args: [
        'api',
        '-X',
        'PUT',
        `${base}/actions/permissions`,
        '-F',
        'enabled=true',
        '-f',
        'allowed_actions=all',
      ],
    },
    {
      label: 'solo merge commit',
      args: [
        'api',
        '-X',
        'PATCH',
        base,
        '-F',
        'allow_merge_commit=true',
        '-F',
        'allow_squash_merge=false',
        '-F',
        'allow_rebase_merge=false',
        '-F',
        'delete_branch_on_merge=false',
      ],
    },
  ];
}

function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const all = argv.includes('--all');
  const repos = resolveRepos(
    argv.filter((a) => !a.startsWith('--')),
    all,
  );
  if (repos.length === 0) {
    console.error('Uso: enable-security-features.mjs <repo...|--all> [--dry-run]');
    process.exit(2);
  }
  let failures = 0;
  for (const repo of repos) {
    console.log(`== ${repo}`);
    for (const step of planFor(repo)) {
      if (dryRun) {
        console.log(`  [dry-run] gh ${step.args.join(' ')}`);
        continue;
      }
      const res = spawnSync('gh', step.args, { encoding: 'utf8' });
      if (res.status === 0) console.log(`  ok: ${step.label}`);
      else {
        failures += 1;
        console.log(`  ERROR: ${step.label}: ${(res.stderr || res.stdout).trim().split('\n')[0]}`);
      }
    }
  }
  if (failures > 0) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
