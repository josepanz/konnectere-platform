#!/usr/bin/env node
// Corre en el shell (workflow mfe-bump.yml). Instala la versión exacta de un MFE ya registrado, abre (o actualiza)
// el PR hacia la rama destino y, en modo auto-merge, espera los checks y mergea con merge commit.
//
// Entrada (variables de entorno, las pone el workflow desde client_payload o workflow_dispatch):
//   MFE_PACKAGE  <scope>/<prefijo><id>-web (ver konnectere.config.json)  MFE_VERSION  versión exacta
//   MFE_CHANNEL  beta|next|latest                  MFE_MODE     mr|auto-merge
//   GH_TOKEN     PACKAGES_TOKEN (scope repo); GITHUB_REPOSITORY del shell
//   --dry-run    valida y muestra el plan sin tocar nada
//   --refresh <rama>   modo de refresco (sin variables MFE_*): rehace sobre <rama> los PRs/MRs abiertos `mfe/*` que quedaron
//                      en conflicto o desactualizados (otro bump mergeó antes). Paquete y versión salen del título.
//   --provider gitlab  variante GitLab (job mfe-bump): MR por push options, auto-merge con merge_when_pipeline_succeeds;
//                      usa CI_API_V4_URL, CI_PROJECT_ID, CI_PROJECT_PATH, CI_SERVER_HOST y MFE_BUMP_TOKEN
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, loadConfig, matchMfePackage, resolveConfig } from './config.mjs';
import { channelForBranch, planBump, replaceDependency } from './lib.mjs';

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

const BUMP_TITLE = /^chore\(mfe\): (@[a-z0-9-]+\/[a-z0-9-]+-web) (\S+)$/;

/** Paquete y versión de un título `chore(mfe): <pkg> <version>`; `null` si no es de un bump. */
export function parseBumpTitle(title, config = resolveConfig(DEFAULT_CONFIG)) {
  const m = BUMP_TITLE.exec(String(title ?? '').trim());
  return m && matchMfePackage(config, m[1]) ? { package: m[1], version: m[2] } : null;
}

/** GitHub: ¿el PR choca con el destino o quedó atrás? (`mergeable` / `mergeStateStatus` de `gh pr view`). */
export function isStaleGithub({ mergeable, mergeStateStatus } = {}) {
  return mergeable === 'CONFLICTING' || ['DIRTY', 'BEHIND'].includes(mergeStateStatus);
}

/** GitLab: ¿el MR tiene conflictos o necesita rebase? */
export function isStaleGitlab({ has_conflicts: hasConflicts, detailed_merge_status: status } = {}) {
  return hasConflicts === true || ['conflict', 'need_rebase'].includes(status);
}

/** ¿El estado de mergeabilidad todavía no se calculó? (UNKNOWN en GitHub; checking/unchecked en GitLab). */
export function isMergeStateUnknown(state = {}) {
  return (
    state.mergeable === 'UNKNOWN' ||
    ['checking', 'unchecked', 'preparing'].includes(state.detailed_merge_status)
  );
}

/**
 * Consulta el estado de mergeabilidad reintentando mientras siga sin calcular (GitHub lo hace de forma perezosa).
 * `fetchState()` devuelve el objeto crudo del proveedor; devuelve el último leído.
 */
export async function resolveMergeState(
  fetchState,
  { attempts = 4, delayMs = 5000, sleep: wait = sleep } = {},
) {
  let state = await fetchState();
  for (let i = 1; i < attempts && isMergeStateUnknown(state); i += 1) {
    await wait(delayMs);
    state = await fetchState();
  }
  return state;
}

/**
 * Elige qué PRs/MRs refrescar. Cada candidato: { number, branch, title, body, stale }. Se refrescan los de una rama
 * `mfe/*` con título de bump válido que estén en conflicto o atrasados. Los de modo auto-merge (GitHub lo anota en el
 * cuerpo) se omiten: su propio run ya rehace la rama al reintentar el merge.
 */
export function selectRefreshTargets(candidates, config = resolveConfig(DEFAULT_CONFIG)) {
  return candidates
    .filter((c) => c.stale && String(c.branch).startsWith('mfe/'))
    .filter((c) => !/Modo: `auto-merge`/.test(c.body ?? ''))
    .flatMap((c) => {
      const parsed = parseBumpTitle(c.title, config);
      return parsed ? [{ number: c.number, branch: c.branch, ...parsed }] : [];
    });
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
  setGitlabRemote(env);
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

/** Apunta `origin` al repo de GitLab con el token (el push del bump usa ese remoto). */
function setGitlabRemote(env) {
  sh('git', [
    'remote',
    'set-url',
    'origin',
    `https://oauth2:${env.MFE_BUMP_TOKEN}@${env.CI_SERVER_HOST}/${env.CI_PROJECT_PATH}.git`,
  ]);
}

/** Candidatos de GitHub: PRs abiertos hacia `target` con su estado de mergeabilidad. */
async function listCandidatesGithub(target) {
  const prs = JSON.parse(
    gh([
      'pr',
      'list',
      '--base',
      target,
      '--state',
      'open',
      '--json',
      'number,headRefName,title,body',
      '--limit',
      '100',
    ]),
  );
  const candidates = [];
  for (const pr of prs.filter((p) => p.headRefName.startsWith('mfe/'))) {
    const state = await resolveMergeState(() =>
      JSON.parse(gh(['pr', 'view', String(pr.number), '--json', 'mergeable,mergeStateStatus'])),
    );
    log(`PR #${pr.number}: mergeable=${state.mergeable} estado=${state.mergeStateStatus}`);
    candidates.push({
      number: pr.number,
      branch: pr.headRefName,
      title: pr.title,
      body: pr.body,
      stale: isStaleGithub(state),
    });
  }
  return candidates;
}

/** Candidatos de GitLab: MRs abiertos hacia `target` con su estado de mergeabilidad. */
async function listCandidatesGitlab(target, env) {
  const api = `${env.CI_API_V4_URL}/projects/${env.CI_PROJECT_ID}/merge_requests`;
  const headers = { 'PRIVATE-TOKEN': env.MFE_BUMP_TOKEN ?? '' };
  const get = async (url) => {
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`GitLab: ${url} respondió HTTP ${res.status}`);
    return res.json();
  };
  const mrs = await get(`${api}?state=opened&target_branch=${target}&per_page=100`);
  const candidates = [];
  for (const mr of mrs.filter((m) => m.source_branch.startsWith('mfe/'))) {
    const state = await resolveMergeState(() => get(`${api}/${mr.iid}`));
    log(`MR !${mr.iid}: conflictos=${state.has_conflicts} estado=${state.detailed_merge_status}`);
    candidates.push({
      number: mr.iid,
      branch: mr.source_branch,
      title: mr.title,
      body: mr.description,
      stale: isStaleGitlab(state),
    });
  }
  return candidates;
}

/** Modo refresco: rehace sobre `target` las ramas de bump en conflicto o atrasadas. */
async function refresh({ target, gitlab, dryRun, env, config }) {
  const channel = channelForBranch(target);
  if (!channel) throw new Error(`rama destino inválida: '${target}' (develop|qa|master)`);
  if (gitlab) setGitlabRemote(env);
  const candidates = gitlab
    ? await listCandidatesGitlab(target, env)
    : await listCandidatesGithub(target);
  const targets = selectRefreshTargets(candidates, config);
  log(`${targets.length} PR(s) de bump a refrescar hacia ${target}.`);
  if (dryRun) {
    console.log(JSON.stringify(targets, null, 2));
    return;
  }
  sh('git', ['config', 'user.name', `${config.name}-bot`]);
  sh('git', ['config', 'user.email', `${config.name}-bot@users.noreply.github.com`]);
  const failures = [];
  for (const item of targets) {
    try {
      const plan = planBump(
        { package: item.package, version: item.version, channel, mode: 'mr' },
        config,
      );
      // El PR/MR ya existe: sin push options (en GitLab `merge_request.create` no aplica).
      const prepared = prepareBranch({ plan, branch: item.branch, pushOptions: [] });
      if (prepared)
        log(`#${item.number}: ${item.branch} rehecha sobre ${target} (${prepared.sha}).`);
      else log(`#${item.number}: ${target} ya tiene la versión, queda para cerrar a mano.`);
    } catch (error) {
      failures.push(item.number);
      console.error(
        `[mfe-bump] #${item.number}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (failures.length > 0) throw new Error(`no se pudo refrescar: ${failures.join(', ')}`);
}

/** ¿Se pidió `--provider gitlab`? */
function isGitlab(argv) {
  const i = argv.indexOf('--provider');
  return i !== -1 && argv[i + 1] === 'gitlab';
}

async function main() {
  const env = process.env;
  const argv = process.argv;
  const dryRun = argv.includes('--dry-run');
  const config = loadConfig();
  const refreshIndex = argv.indexOf('--refresh');
  if (refreshIndex !== -1) {
    await refresh({
      target: argv[refreshIndex + 1],
      gitlab: isGitlab(argv),
      dryRun,
      env,
      config,
    });
    return;
  }
  const plan = planBump(
    {
      package: env.MFE_PACKAGE,
      version: env.MFE_VERSION,
      channel: env.MFE_CHANNEL,
      mode: env.MFE_MODE,
    },
    config,
  );
  const repo = env.GITHUB_REPOSITORY;
  log(`${env.MFE_PACKAGE}@${env.MFE_VERSION} -> ${plan.target}, modo ${plan.mode}.`);
  if (dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  const gitlab = isGitlab(argv);
  sh('git', ['config', 'user.name', `${config.name}-bot`]);
  sh('git', ['config', 'user.email', `${config.name}-bot@users.noreply.github.com`]);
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
