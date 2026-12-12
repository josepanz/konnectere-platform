#!/usr/bin/env node
// Reporte de atraso de MFEs (shell). Para cada MFE registrado y cada rama larga compara la versión instalada con la
// del dist-tag de su canal (develop->beta, qa->next, master->latest) y mantiene UN issue con el label `mfe-drift`:
// lo crea o actualiza si hay atraso y lo cierra si no hay.
// Uso: node scripts/mfe/drift.mjs [--dry-run]   (en el shell, con las ramas remotas disponibles: fetch-depth 0)
// Entorno: GH_TOKEN, GITHUB_REPOSITORY, NODE_AUTH_TOKEN (read:packages para `npm view`).
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANNEL_BY_BRANCH, installedVersion } from './lib.mjs';

export const LABEL = 'mfe-drift';
export const ISSUE_TITLE = 'Atraso de MFEs respecto a su canal';
const REGISTRY = 'https://npm.pkg.github.com';
const MFE_DEP = /^@konnectere\/[a-z0-9-]+-web$/;

/** Compara dos semver (con prerrelease). Devuelve <0, 0 o >0. */
export function compareSemver(a, b) {
  const parse = (v) => {
    const [core, pre] = v.split('-', 2);
    return { nums: core.split('.').map(Number), pre: pre ? pre.split('.') : [] };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i += 1) if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  if (x.pre.length === 0 && y.pre.length === 0) return 0;
  if (x.pre.length === 0) return 1;
  if (y.pre.length === 0) return -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) {
      if (Number(p) !== Number(q)) return Number(p) - Number(q);
    } else if (pn !== qn) return pn ? -1 : 1;
    else if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

/** MFEs registrados en un package.json: { alias, pkg, installed }. */
export function registeredMfes(packageJson) {
  const deps = { ...(packageJson.devDependencies ?? {}), ...(packageJson.dependencies ?? {}) };
  const out = [];
  for (const [alias, spec] of Object.entries(deps)) {
    if (!MFE_DEP.test(alias)) continue;
    const pkg = /^npm:(@[^@]+\/[^@]+)@/.exec(spec)?.[1];
    if (pkg) out.push({ alias, pkg, installed: installedVersion(spec), spec });
  }
  return out;
}

/**
 * rows: [{ branch, alias, pkg, installed, tagVersion }]. Hay atraso si la instalada es menor que la del dist-tag.
 */
export function computeDrift(rows) {
  return rows
    .filter((r) => r.installed && r.tagVersion && compareSemver(r.installed, r.tagVersion) < 0)
    .map((r) => ({ ...r, channel: CHANNEL_BY_BRANCH[r.branch] }));
}

export function renderIssueBody(drift, generatedAt) {
  const lines = [
    `Reporte semanal de atraso de MFEs (${generatedAt}). Se actualiza solo y se cierra cuando no hay atraso.`,
    '',
    '| MFE | Rama | Canal | Instalada | Publicada | Cómo actualizar |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const d of drift) {
    lines.push(
      `| \`${d.pkg}\` | ${d.branch} | ${d.channel} | ${d.installed} | ${d.tagVersion} | workflow \`mfe-bump\` (package, version, channel=${d.channel}, mode=mr) |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  return { status: res.status, out: res.stdout ?? '', err: res.stderr ?? '' };
}

function distTags(pkg) {
  const res = run('npm', ['view', pkg, 'dist-tags', '--json', '--registry', REGISTRY]);
  if (res.status !== 0) return {};
  try {
    return JSON.parse(res.out);
  } catch {
    return {};
  }
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const rows = [];
  const tagCache = new Map();
  for (const branch of Object.keys(CHANNEL_BY_BRANCH)) {
    const show = run('git', ['show', `origin/${branch}:package.json`]);
    if (show.status !== 0) {
      console.log(`[mfe-drift] sin rama origin/${branch}: se omite.`);
      continue;
    }
    for (const mfe of registeredMfes(JSON.parse(show.out))) {
      if (!tagCache.has(mfe.pkg)) tagCache.set(mfe.pkg, distTags(mfe.pkg));
      rows.push({ branch, ...mfe, tagVersion: tagCache.get(mfe.pkg)[CHANNEL_BY_BRANCH[branch]] });
    }
  }
  const drift = computeDrift(rows);
  console.log(`[mfe-drift] ${rows.length} combinaciones revisadas, ${drift.length} con atraso.`);
  const body = renderIssueBody(drift, new Date().toISOString().slice(0, 10));
  if (dryRun) {
    console.log(drift.length ? body : 'Sin atraso: se cerraría el issue.');
    return;
  }
  const repo = process.env.GITHUB_REPOSITORY;
  run('gh', [
    'label',
    'create',
    LABEL,
    '--color',
    'fbca04',
    '--description',
    'Atraso de MFEs respecto a su canal',
    '--repo',
    repo,
  ]);
  const found = JSON.parse(
    run('gh', [
      'issue',
      'list',
      '--repo',
      repo,
      '--label',
      LABEL,
      '--state',
      'open',
      '--json',
      'number',
      '--limit',
      '1',
    ]).out || '[]',
  )[0];
  if (drift.length > 0) {
    if (found) {
      run('gh', ['issue', 'edit', String(found.number), '--repo', repo, '--body', body]);
      console.log(`[mfe-drift] issue #${found.number} actualizado.`);
    } else {
      const res = run('gh', [
        'issue',
        'create',
        '--repo',
        repo,
        '--title',
        ISSUE_TITLE,
        '--label',
        LABEL,
        '--body',
        body,
      ]);
      console.log(`[mfe-drift] issue creado: ${res.out.trim()}`);
    }
  } else if (found) {
    run('gh', [
      'issue',
      'close',
      String(found.number),
      '--repo',
      repo,
      '--comment',
      'Sin atraso: los MFEs están al día con su canal.',
    ]);
    console.log(`[mfe-drift] sin atraso: issue #${found.number} cerrado.`);
  } else console.log('[mfe-drift] sin atraso y sin issue abierto.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
