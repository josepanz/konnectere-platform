#!/usr/bin/env node
// Promoción del shell entre ramas largas (ADR 0015). Un PR normal develop->qa o qa->master arrastra package.json,
// pnpm-lock.yaml y CHANGELOG.md de la rama origen (versiones beta/next y notas de release de otro canal). Este script
// corta `prom/<from>-to-<to>` desde el destino, mergea el origen sin commitear, restaura esos tres archivos del destino y
// abre el PR. Soporta la promoción (develop->qa, qa->master) y el back-merge (master->qa, qa->develop).
// Uso: node scripts/mfe/promote.mjs --from <rama> --to <rama> [--dry-run] [--no-pr] [--provider gitlab]
// Entorno GitHub: GH_TOKEN (PACKAGES_TOKEN: un PR creado con GITHUB_TOKEN no dispara CI). Requiere checkout con fetch-depth 0.
// Entorno GitLab (--provider gitlab): MFE_BUMP_TOKEN (api + write_repository), CI_SERVER_HOST y CI_PROJECT_PATH. El MR se
// crea con push options al pushear la rama (igual que bump.mjs).
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Archivos que cada rama larga conserva como propios. */
export const PRESERVED = ['package.json', 'pnpm-lock.yaml', 'CHANGELOG.md'];
export const PROMOTIONS = ['develop>qa', 'qa>master', 'master>qa', 'qa>develop'];

/** Push options que crean el MR en GitLab (en GitHub el PR se crea con `gh`). */
export function gitlabPushOptions(plan, to) {
  return [
    '-o',
    'merge_request.create',
    '-o',
    `merge_request.target=${to}`,
    '-o',
    `merge_request.title=${plan.title}`,
    '-o',
    `merge_request.description=${plan.body}`,
  ];
}

/** URL del remoto de GitLab con el token (el job corre con un checkout de solo lectura). */
export function gitlabRemoteUrl(env) {
  for (const key of ['MFE_BUMP_TOKEN', 'CI_SERVER_HOST', 'CI_PROJECT_PATH']) {
    if (!env[key]) throw new Error(`falta ${key} para --provider gitlab`);
  }
  return `https://oauth2:${env.MFE_BUMP_TOKEN}@${env.CI_SERVER_HOST}/${env.CI_PROJECT_PATH}.git`;
}

/** Argumentos de `git push` de la rama de promoción según el proveedor. */
export function pushArgs({ provider = 'github', plan, to, remote = 'origin' }) {
  const options = provider === 'gitlab' ? gitlabPushOptions(plan, to) : [];
  return ['push', '--quiet', '--force-with-lease', ...options, '-u', remote, plan.branch];
}

export function planPromotion(from, to) {
  if (!PROMOTIONS.includes(`${from}>${to}`)) {
    throw new Error(`promoción no soportada: ${from} -> ${to} (${PROMOTIONS.join(', ')})`);
  }
  return {
    branch: `prom/${from}-to-${to}`,
    title: `chore: promoción ${from} a ${to}`,
    body: `Promoción ${from} a ${to} con \`scripts/mfe/promote.mjs\`: conserva ${PRESERVED.join(', ')} de ${to}. Mergear con merge commit.`,
    commit: `chore: promoción ${from} a ${to} (conserva ${PRESERVED.join(', ')} de ${to})`,
  };
}

function git(cwd, args, { allowFail = false } = {}) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`git ${args.join(' ')}: ${(res.stderr || res.stdout).trim()}`);
  }
  return res;
}

/**
 * Prepara la rama de promoción y la deja commiteada y pusheada. Devuelve { branch, changed, plan }.
 * `changed=false` cuando el origen no aporta nada más que los archivos conservados (no hay PR que abrir).
 */
export function promote({
  cwd,
  from,
  to,
  remote = 'origin',
  push = true,
  provider = 'github',
  log = () => {},
}) {
  const plan = planPromotion(from, to);
  git(cwd, ['fetch', '--quiet', remote]);
  git(cwd, ['checkout', '--quiet', '-f', '-B', plan.branch, `${remote}/${to}`]);
  git(cwd, ['merge', '--no-ff', '--no-commit', `${remote}/${from}`], { allowFail: true });
  for (const file of PRESERVED) {
    const exists = git(cwd, ['cat-file', '-e', `${remote}/${to}:${file}`], { allowFail: true });
    if (exists.status === 0) git(cwd, ['checkout', `${remote}/${to}`, '--', file]);
    else git(cwd, ['rm', '-q', '-f', '--ignore-unmatch', '--', file]);
  }
  const unmerged = git(cwd, ['diff', '--name-only', '--diff-filter=U']).stdout.trim();
  if (unmerged) {
    git(cwd, ['merge', '--abort'], { allowFail: true });
    throw new Error(`conflictos fuera de los archivos conservados:\n${unmerged}`);
  }
  const staged = git(cwd, ['diff', '--cached', '--name-only']).stdout.trim();
  if (!staged) {
    git(cwd, ['merge', '--abort'], { allowFail: true });
    log(`${from} no aporta cambios a ${to} (salvo ${PRESERVED.join(', ')}): nada que promover.`);
    return { branch: plan.branch, changed: false, plan };
  }
  git(cwd, ['commit', '--quiet', '-m', plan.commit]);
  if (push) git(cwd, pushArgs({ provider, plan, to, remote }));
  log(`rama ${plan.branch} lista con ${staged.split('\n').length} archivos de ${from}.`);
  return { branch: plan.branch, changed: true, plan };
}

function openPullRequest(cwd, to, plan) {
  const gh = (args) => spawnSync('gh', args, { cwd, encoding: 'utf8' });
  const open = gh([
    'pr',
    'list',
    '--base',
    to,
    '--head',
    plan.branch,
    '--state',
    'open',
    '--json',
    'url',
    '-q',
    '.[0].url',
  ]);
  if (open.stdout.trim()) return open.stdout.trim();
  const res = gh([
    'pr',
    'create',
    '--base',
    to,
    '--head',
    plan.branch,
    '--title',
    plan.title,
    '--body',
    plan.body,
  ]);
  if (res.status !== 0) throw new Error(`gh pr create: ${res.stderr.trim()}`);
  return res.stdout.trim();
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function main() {
  const [from, to] = [arg('--from'), arg('--to')];
  const plan = planPromotion(from, to);
  const log = (msg) => console.log(`[mfe-promote] ${msg}`);
  if (process.argv.includes('--dry-run')) return log(JSON.stringify(plan, null, 2));
  const provider = arg('--provider') ?? 'github';
  if (!['github', 'gitlab'].includes(provider)) throw new Error(`proveedor inválido: ${provider}`);
  if (provider === 'gitlab') {
    git(process.cwd(), ['remote', 'set-url', 'origin', gitlabRemoteUrl(process.env)]);
  }
  const result = promote({ cwd: process.cwd(), from, to, provider, log });
  if (provider === 'gitlab') {
    if (result.changed) log('MR creado por push options.');
  } else if (result.changed && !process.argv.includes('--no-pr')) {
    log(`PR: ${openPullRequest(process.cwd(), to, plan)}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[mfe-promote] ERROR: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
