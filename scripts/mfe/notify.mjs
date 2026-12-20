#!/usr/bin/env node
// Corre en el CI de un MFE, después del release (workflow mfe-notify.yml). Si hubo versión nueva y el PR de origen
// pidió la propagación con una palabra clave ([auto-merge], [mr]/[pr]; [skip]/[no-install] anula), dispara
// `repository_dispatch` (event_type mfe-release) al repo del shell.
//
// Entrada (variables de entorno):
//   MFE_BRANCH         rama que publicó (develop|qa|master)
//   MFE_RELEASED       "true" si el package.json cambió de versión durante el release
//   MFE_VERSION        versión nueva
//   MFE_SHA            commit que disparó el workflow (para encontrar el PR mergeado)
//   MFE_SHELL_REPO     owner/repo del shell (default <owner>/<name>-shell de la config)
//   MFE_MODE           opcional: fuerza el modo (auto-merge|mr|skip), útil en corridas manuales
//   GH_TOKEN           PACKAGES_TOKEN (scope repo) para despachar al shell; GITHUB_REPOSITORY del repo actual
//   --dry-run          no despacha: imprime el payload
//   --provider gitlab  variante GitLab: usa CI_API_V4_URL, CI_PROJECT_ID, CI_COMMIT_SHA, CI_COMMIT_BRANCH, MFE_BUMP_TOKEN
//                      y dispara un pipeline del shell (MFE_SHELL_PROJECT, ej. grupo/konnectere-shell, rama MFE_SHELL_REF)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, shellRepo } from './config.mjs';
import { planNotify } from './lib.mjs';

function gh(args) {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- herramienta de CLI de desarrollo/CI (gh): se resuelve por PATH a propósito (runner o equipo del dev), no se ejecuta entrada externa
  const res = spawnSync('gh', args, { encoding: 'utf8' });
  if (res.status !== 0)
    throw new Error(`gh ${args.slice(0, 2).join(' ')}: ${(res.stderr || res.stdout).trim()}`);
  return res.stdout;
}

/** Título, descripción y todos los commits del PR mergeado que originó el commit; más el mensaje del commit. */
export function collectTexts({ repo, sha, branch }, run = gh) {
  const texts = [];
  try {
    texts.push(JSON.parse(run(['api', `repos/${repo}/commits/${sha}`])).commit.message);
  } catch {
    // sin acceso al commit: se sigue con el PR
  }
  try {
    const pulls = JSON.parse(run(['api', `repos/${repo}/commits/${sha}/pulls`]));
    const pr = pulls.find((p) => p.merged_at && p.base?.ref === branch);
    if (pr) {
      texts.push(pr.title ?? '', pr.body ?? '');
      const commits = JSON.parse(
        run(['api', `repos/${repo}/pulls/${pr.number}/commits`, '--paginate']),
      );
      for (const c of commits) texts.push(c.commit?.message ?? '');
    }
  } catch {
    // sin PR de origen: se mira sólo el commit
  }
  return texts;
}

async function glApi(env, path, init = {}) {
  const res = await fetch(`${env.CI_API_V4_URL}${path}`, {
    ...init,
    headers: { 'PRIVATE-TOKEN': env.MFE_BUMP_TOKEN ?? '', 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error(`GitLab ${init.method ?? 'GET'} ${path}: HTTP ${res.status}`);
  return res.json();
}

/** Variante GitLab de collectTexts: MR mergeado del commit, su título, descripción y commits. */
export async function collectTextsGitLab(env, api = (path) => glApi(env, path)) {
  const texts = [env.CI_COMMIT_MESSAGE ?? ''];
  try {
    const mrs = await api(
      `/projects/${env.CI_PROJECT_ID}/repository/commits/${env.CI_COMMIT_SHA}/merge_requests`,
    );
    const mr = mrs.find((m) => m.state === 'merged' && m.target_branch === env.CI_COMMIT_BRANCH);
    if (mr) {
      texts.push(mr.title ?? '', mr.description ?? '');
      const commits = await api(
        `/projects/${env.CI_PROJECT_ID}/merge_requests/${mr.iid}/commits?per_page=100`,
      );
      for (const c of commits) texts.push(c.message ?? '');
    }
  } catch {
    // sin MR de origen: sólo el mensaje del commit
  }
  return texts;
}

async function mainGitLab() {
  const env = process.env;
  const log = (msg) => console.log(`[mfe-notify] ${msg}`);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')).name;
  const released = env.MFE_RELEASED === 'true';
  const forced = env.MFE_MODE ? env.MFE_MODE.toLowerCase() : undefined;
  const texts = released && !forced ? await collectTextsGitLab(env) : [];
  const plan = planNotify({
    branch: env.CI_COMMIT_BRANCH,
    pkg,
    version: env.MFE_VERSION,
    released,
    texts,
    forcedMode: forced,
    config: loadConfig(),
  });
  if (plan.action === 'none') {
    log(`no se propaga: ${plan.reason}.`);
    process.exit(plan.error ? 1 : 0);
  }
  log(
    `${plan.payload.package}@${plan.payload.version} (${plan.payload.channel}) modo ${plan.payload.mode}: ${plan.reason}.`,
  );
  if (process.argv.includes('--dry-run')) return console.log(JSON.stringify(plan.payload));
  const variables = Object.entries({
    MFE_PACKAGE: plan.payload.package,
    MFE_VERSION: plan.payload.version,
    MFE_CHANNEL: plan.payload.channel,
    MFE_MODE: plan.payload.mode,
  }).map(([key, value]) => ({ key, value }));
  const project = encodeURIComponent(env.MFE_SHELL_PROJECT ?? '');
  const out = await glApi(env, `/projects/${project}/pipeline`, {
    method: 'POST',
    body: JSON.stringify({ ref: env.MFE_SHELL_REF ?? 'develop', variables }),
  });
  log(`pipeline del shell: ${out.web_url}`);
}

function main() {
  const env = process.env;
  const dryRun = process.argv.includes('--dry-run');
  const log = (msg) => console.log(`[mfe-notify] ${msg}`);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')).name;
  const repo = env.GITHUB_REPOSITORY ?? '';
  const released = env.MFE_RELEASED === 'true';
  const forced = env.MFE_MODE ? env.MFE_MODE.toLowerCase() : undefined;
  const texts =
    released && !forced && env.MFE_SHA
      ? collectTexts({ repo, sha: env.MFE_SHA, branch: env.MFE_BRANCH })
      : [];
  const plan = planNotify({
    branch: env.MFE_BRANCH,
    pkg,
    version: env.MFE_VERSION,
    released,
    texts,
    forcedMode: forced,
    config: loadConfig(),
  });
  if (plan.action === 'none') {
    log(`no se propaga: ${plan.reason}.`);
    process.exit(plan.error ? 1 : 0);
  }
  log(
    `${plan.payload.package}@${plan.payload.version} (${plan.payload.channel}) modo ${plan.payload.mode}: ${plan.reason}.`,
  );
  if (dryRun) {
    console.log(JSON.stringify(plan.payload));
    return;
  }
  const shell = env.MFE_SHELL_REPO ?? shellRepo(loadConfig());
  const { package: p, version, channel, mode } = plan.payload;
  gh([
    'api',
    '-X',
    'POST',
    `repos/${shell}/dispatches`,
    '-f',
    'event_type=mfe-release',
    '-f',
    `client_payload[package]=${p}`,
    '-f',
    `client_payload[version]=${version}`,
    '-f',
    `client_payload[channel]=${channel}`,
    '-f',
    `client_payload[mode]=${mode}`,
  ]);
  log(`repository_dispatch enviado a ${shell}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (
      process.argv.includes('--provider') &&
      process.argv[process.argv.indexOf('--provider') + 1] === 'gitlab'
    ) {
      await mainGitLab();
    } else main();
  } catch (error) {
    console.error(`[mfe-notify] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
