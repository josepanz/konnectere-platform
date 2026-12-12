#!/usr/bin/env node
// Corre en el shell (workflow mfe-bump.yml). Instala la versión exacta de un MFE ya registrado, abre (o actualiza)
// el PR hacia la rama destino y, en modo auto-merge, espera los checks y mergea con merge commit.
//
// Entrada (variables de entorno, las pone el workflow desde client_payload o workflow_dispatch):
//   MFE_PACKAGE  @josepanz/konnectere-<id>-web     MFE_VERSION  versión exacta
//   MFE_CHANNEL  beta|next|latest                  MFE_MODE     mr|auto-merge
//   GH_TOKEN     PACKAGES_TOKEN (scope repo); GITHUB_REPOSITORY del shell
//   --dry-run    valida y muestra el plan sin tocar nada
//   --provider gitlab  variante GitLab (job mfe-bump): MR por push options, auto-merge con merge_when_pipeline_succeeds;
//                      usa CI_API_V4_URL, CI_PROJECT_ID, CI_PROJECT_PATH, CI_SERVER_HOST y MFE_BUMP_TOKEN
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { planBump, replaceDependency } from './lib.mjs';

const PACKAGE_JSON = 'package.json';
const log = (msg) => console.log(`[mfe-bump] ${msg}`);

function sh(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (res.status !== 0 && !opts.allowFail) {
    throw new Error(`${cmd} ${args.join(' ')}: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return res;
}
const gh = (args, opts) => sh('gh', args, opts).stdout;

/**
 * Evalúa el estado de los check-runs. `required` son los nombres que deben existir y haber terminado: evita mergear
 * en la ventana en la que sólo `verify` apareció y jobs con `needs` (ej. `e2e`) todavía no.
 * Devuelve 'failed' | 'pending' | 'ok'.
 */
export function evaluateChecks(runs, required = ['verify']) {
  const failed = runs.filter(
    (r) => r.status === 'completed' && !['success', 'neutral', 'skipped'].includes(r.conclusion),
  );
  if (failed.length > 0) return { state: 'failed', failed: failed.map((r) => r.name) };
  const missing = required.filter((name) => !runs.some((r) => r.name === name));
  const pending = runs.filter((r) => r.status !== 'completed');
  if (runs.length === 0 || missing.length > 0 || pending.length > 0)
    return { state: 'pending', missing, pending: pending.map((r) => r.name) };
  return { state: 'ok' };
}

/** Checks requeridos: MFE_REQUIRED_CHECKS (coma) o `verify` + `e2e` si el workflow local define ese job. */
export function requiredChecks(env = process.env, workflowText = '') {
  if (env.MFE_REQUIRED_CHECKS)
    return env.MFE_REQUIRED_CHECKS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  return /^ {2}e2e:/m.test(workflowText) ? ['verify', 'e2e'] : ['verify'];
}

/** ¿El error de `gh pr merge` se debe a que la rama del PR quedó desactualizada o en conflicto con el destino? */
export function isMergeConflict(message) {
  return /not mergeable|merge conflict|conflicts?\b|out of date|base branch was modified|cannot be cleanly created/i.test(
    String(message),
  );
}

/**
 * Mergea reintentando sólo ante conflicto. Los bumps de distintos paquetes corren en paralelo y tocan los mismos
 * `package.json` y lock del destino: el primero en mergear deja desactualizados a los demás. En cada reintento
 * `rebuild()` recrea la rama sobre el destino actual y devuelve el nuevo sha (o `null` si ya no hay nada que hacer).
 */
export async function mergeWithRetry({
  wait,
  merge,
  rebuild,
  maxAttempts = 3,
  log: out = () => {},
}) {
  for (let attempt = 1; ; attempt += 1) {
    await wait();
    try {
      await merge();
      return 'merged';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!isMergeConflict(message) || attempt >= maxAttempts) throw error;
      out(
        `merge con conflicto (intento ${attempt}/${maxAttempts}): se rehace la rama sobre el destino.`,
      );
      if ((await rebuild()) === null) return 'noop';
    }
  }
}

/** Espera a que terminen los checks requeridos del commit y falla si alguno falló. */
async function waitForChecks(repo, sha, { timeoutMs = 25 * 60_000, pollMs = 30_000 } = {}) {
  let workflow = '';
  try {
    workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  } catch {
    // sin workflow local: sólo `verify`
  }
  const required = requiredChecks(process.env, workflow);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const runs = JSON.parse(
      gh(['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`]),
    ).check_runs;
    const result = evaluateChecks(runs, required);
    log(`checks: total=${runs.length} requeridos=${required.join(',')} estado=${result.state}`);
    if (result.state === 'failed')
      throw new Error(`checks fallidos (${result.failed.join(', ')}): no se mergea`);
    if (result.state === 'ok') return;
    if (Date.now() > deadline) throw new Error('se agotó la espera de los checks: no se mergea');
    await sleep(pollMs);
  }
}

/**
 * Deja `branch` = destino actual + el bump (checkout -B desde origin/<destino>, o sea un rebase del bump), con un único
 * commit. Devuelve { sha, previous } o null si el destino ya tiene la versión.
 */
function prepareBranch({ plan, branch, pushOptions }) {
  sh('git', ['fetch', '--quiet', 'origin', plan.target]);
  sh('git', ['checkout', '--quiet', '-B', branch, `origin/${plan.target}`]);
  const source = readFileSync(PACKAGE_JSON, 'utf8');
  const replaced = replaceDependency(source, plan.alias, plan.spec);
  if (!replaced.found) {
    throw new Error(
      `${plan.alias} no está registrado en el shell: este mecanismo no registra MFEs nuevos. ` +
        `Registralo primero con \`pnpm mfe:add ${plan.id.replace(/-web$/, '')}\` y volvé a correr el bump.`,
    );
  }
  if (replaced.previous === plan.spec) {
    log(`${plan.target} ya tiene ${plan.spec}: nada que hacer.`);
    return null;
  }
  log(`${plan.alias}: ${replaced.previous} -> ${plan.spec}`);
  writeFileSync(PACKAGE_JSON, replaced.text);
  sh('pnpm', ['install', '--lockfile-only', '--ignore-scripts']);

  const changed = sh('git', ['status', '--porcelain'])
    .stdout.split('\n')
    .filter(Boolean)
    .map((l) => l.slice(3))
    .sort();
  if (changed.join(',') !== 'package.json,pnpm-lock.yaml') {
    throw new Error(`el bump tocó archivos inesperados: ${changed.join(', ')}`);
  }
  sh('git', ['add', PACKAGE_JSON, 'pnpm-lock.yaml']);
  sh('git', ['commit', '--quiet', '--no-verify', '-m', plan.title]);
  sh('git', ['push', '--quiet', '--force', ...pushOptions, 'origin', `HEAD:refs/heads/${branch}`]);
  return { sha: sh('git', ['rev-parse', 'HEAD']).stdout.trim(), previous: replaced.previous };
}

/** PR/MR abierto del mismo paquete hacia el mismo destino en GitLab (y deja `origin` con el token para el push). */
async function findOpenGitlab(plan, env) {
  const url = `${env.CI_API_V4_URL}/projects/${env.CI_PROJECT_ID}/merge_requests?state=opened&target_branch=${plan.target}&per_page=100`;
  const res = await fetch(url, { headers: { 'PRIVATE-TOKEN': env.MFE_BUMP_TOKEN ?? '' } });
  if (!res.ok) throw new Error(`GitLab: no se pudieron listar los MRs (HTTP ${res.status})`);
  const found = (await res.json()).find((mr) => mr.source_branch.startsWith(plan.branchPrefix));
  sh('git', [
    'remote',
    'set-url',
    'origin',
    `https://oauth2:${env.MFE_BUMP_TOKEN}@${env.CI_SERVER_HOST}/${env.CI_PROJECT_PATH}.git`,
  ]);
  return found ? { number: found.iid, headRefName: found.source_branch } : undefined;
}

/** PR abierto del mismo paquete hacia el mismo destino en GitHub. */
function findOpenGithub(plan) {
  const prs = JSON.parse(
    gh([
      'pr',
      'list',
      '--base',
      plan.target,
      '--state',
      'open',
      '--json',
      'number,headRefName,url',
      '--limit',
      '100',
    ]),
  );
  return prs.find((pr) => pr.headRefName.startsWith(plan.branchPrefix));
}

/** Push options que crean el MR en GitLab (en GitHub el PR se crea con `gh`, sin push options). */
function gitlabPushOptions(plan) {
  return [
    '-o',
    'merge_request.create',
    '-o',
    `merge_request.target=${plan.target}`,
    '-o',
    `merge_request.title=${plan.title}`,
    '-o',
    `merge_request.description=Release: ${plan.releaseUrl} (ADR 0011)`,
    '-o',
    'merge_request.remove_source_branch',
    ...(plan.mode === 'auto-merge' ? ['-o', 'merge_request.merge_when_pipeline_succeeds'] : []),
  ];
}

/** Crea o actualiza el PR de GitHub del bump. Devuelve su número. */
function upsertPullRequest({ plan, env, branch, open, previous }) {
  const body =
    `Actualiza \`${plan.alias}\` a \`${env.MFE_VERSION}\` (\`${previous}\` antes).\n\n` +
    `- Release: ${plan.releaseUrl}\n- Canal: \`${env.MFE_CHANNEL}\` -> rama \`${plan.target}\`\n- Modo: \`${plan.mode}\`\n\n` +
    'PR generado por el mecanismo de propagación de MFEs (ADR 0011): se pidió con `[auto-merge]` o `[mr]` en el PR del MFE.';
  if (open?.number) {
    gh(['pr', 'edit', String(open.number), '--title', plan.title, '--body', body]);
    log(`PR #${open.number} actualizado.`);
    return open.number;
  }
  const url = gh([
    'pr',
    'create',
    '--base',
    plan.target,
    '--head',
    branch,
    '--title',
    plan.title,
    '--body',
    body,
  ]).trim();
  log(`PR creado: ${url}`);
  return Number(url.split('/').pop());
}

/** Auto-merge del PR: espera los checks del commit y mergea con merge commit (reintenta reconstruyendo la rama). */
async function autoMerge({ plan, repo, branch, pushOptions, number, sha: initialSha }) {
  let sha = initialSha;
  const result = await mergeWithRetry({
    wait: () => waitForChecks(repo, sha),
    merge: () => gh(['pr', 'merge', String(number), '--merge']),
    rebuild: () => {
      const next = prepareBranch({ plan, branch, pushOptions });
      if (next) sha = next.sha;
      return next ? next.sha : null;
    },
    log,
  });
  if (result === 'noop')
    log(`PR #${number}: el destino ya tiene la versión, queda para cerrar a mano.`);
  else log(`PR #${number} mergeado con merge commit.`);
}

async function main() {
  const env = process.env;
  const dryRun = process.argv.includes('--dry-run');
  const plan = planBump({
    package: env.MFE_PACKAGE,
    version: env.MFE_VERSION,
    channel: env.MFE_CHANNEL,
    mode: env.MFE_MODE,
  });
  const repo = env.GITHUB_REPOSITORY;
  log(`${env.MFE_PACKAGE}@${env.MFE_VERSION} -> ${plan.target}, modo ${plan.mode}.`);
  if (dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  const gitlab =
    process.argv.includes('--provider') &&
    process.argv[process.argv.indexOf('--provider') + 1] === 'gitlab';
  sh('git', ['config', 'user.name', 'konnectere-bot']);
  sh('git', ['config', 'user.email', 'konnectere-bot@users.noreply.github.com']);
  sh('git', ['fetch', '--quiet', 'origin', plan.target]);

  // ¿Hay un PR abierto del mismo paquete hacia el mismo destino? Se reutiliza su rama.
  const open = gitlab ? await findOpenGitlab(plan, env) : findOpenGithub(plan);
  const branch = open?.headRefName ?? plan.branch;
  const pushOptions = gitlab ? gitlabPushOptions(plan) : [];
  const prepared = prepareBranch({ plan, branch, pushOptions });
  if (!prepared || gitlab) return;

  const number = upsertPullRequest({ plan, env, branch, open, previous: prepared.previous });
  if (plan.mode !== 'auto-merge') {
    log('queda abierto para revisión.');
    return;
  }
  await autoMerge({ plan, repo, branch, pushOptions, number, sha: prepared.sha });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[mfe-bump] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
