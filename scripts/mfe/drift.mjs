#!/usr/bin/env node
// Reporte de atraso de MFEs (shell). Para cada MFE registrado y cada rama larga compara la versión instalada con la
// versión efectiva de su canal (develop->beta, qa->next, master->latest; ver newestForChannel: la más nueva entre el
// dist-tag del canal y los más estables) y mantiene UN issue con el label `mfe-drift`: lo crea o actualiza si hay atraso y lo cierra si no hay.
// Uso: node scripts/mfe/drift.mjs [--dry-run]   (en el shell, con las ramas remotas disponibles: fetch-depth 0)
// Entorno: GH_TOKEN, GITHUB_REPOSITORY, NODE_AUTH_TOKEN (read:packages para `npm view`).
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, loadConfig, mfeAliasPattern, resolveConfig } from './config.mjs';
import { CHANNEL_BY_BRANCH, aliasPackage, installedVersion } from './lib.mjs';

export const LABEL = 'mfe-drift';
export const ISSUE_TITLE = 'Atraso de MFEs respecto a su canal';
const REGISTRY = 'https://npm.pkg.github.com';

/** Parte un semver en números del núcleo y identificadores de prerrelease. */
function parseSemver(v) {
  const dash = v.indexOf('-');
  const core = dash === -1 ? v : v.slice(0, dash);
  const pre = dash === -1 ? '' : v.slice(dash + 1);
  return { nums: core.split('.').map(Number), pre: pre ? pre.split('.') : [] };
}

/** Compara dos identificadores de prerrelease: los numéricos van antes que los alfanuméricos. */
function comparePreIdentifier(p, q) {
  if (p === undefined) return -1;
  if (q === undefined) return 1;
  const pn = /^\d+$/.test(p);
  const qn = /^\d+$/.test(q);
  if (pn && qn) return Number(p) - Number(q);
  if (pn !== qn) return pn ? -1 : 1;
  if (p === q) return 0;
  return p < q ? -1 : 1;
}

/** Compara dos semver (con prerrelease). Devuelve <0, 0 o >0. */
export function compareSemver(a, b) {
  const x = parseSemver(a);
  const y = parseSemver(b);
  for (let i = 0; i < 3; i += 1) if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  // Sin prerrelease gana (es la versión final).
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  const len = Math.max(x.pre.length, y.pre.length);
  for (let i = 0; i < len; i += 1) {
    const diff = comparePreIdentifier(x.pre[i], y.pre[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Canales que satisfacen a cada canal: uno más estable que el pedido también cuenta (beta <- next <- latest). */
export const CHANNEL_CHAIN = {
  beta: ['beta', 'next', 'latest'],
  next: ['next', 'latest'],
  latest: ['latest'],
};

/**
 * Versión efectiva de un canal: la más nueva por semver entre su dist-tag y los de los canales más estables.
 * Un `next` 1.0.4-next.1 detrás de un `latest` 1.0.4 no es el objetivo del canal next. Devuelve { version, tag } o undefined.
 */
export function newestForChannel(distTags, channel) {
  let best;
  for (const tag of CHANNEL_CHAIN[channel] ?? []) {
    const version = distTags?.[tag];
    if (version && (!best || compareSemver(version, best.version) > 0)) best = { version, tag };
  }
  return best;
}

/** MFEs registrados en un package.json: { alias, pkg, installed }. */
export function registeredMfes(packageJson, config = resolveConfig(DEFAULT_CONFIG)) {
  const mfeDep = mfeAliasPattern(config);
  const deps = { ...(packageJson.devDependencies ?? {}), ...(packageJson.dependencies ?? {}) };
  const out = [];
  for (const [alias, spec] of Object.entries(deps)) {
    if (!mfeDep.test(alias)) continue;
    const pkg = aliasPackage(spec);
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

/** Revisa cada rama de canal y devuelve las filas { branch, alias, pkg, installed, tagVersion }. */
function collectRows() {
  const rows = [];
  const tagCache = new Map();
  for (const branch of Object.keys(CHANNEL_BY_BRANCH)) {
    const show = run('git', ['show', `origin/${branch}:package.json`]);
    if (show.status !== 0) {
      console.log(`[mfe-drift] sin rama origin/${branch}: se omite.`);
      continue;
    }
    for (const mfe of registeredMfes(JSON.parse(show.out), loadConfig())) {
      if (!tagCache.has(mfe.pkg)) tagCache.set(mfe.pkg, distTags(mfe.pkg));
      const target = newestForChannel(tagCache.get(mfe.pkg), CHANNEL_BY_BRANCH[branch]);
      rows.push({ branch, ...mfe, tagVersion: target?.version });
    }
  }
  return rows;
}

/** Issue abierto con el label `mfe-drift` (lo crea el label si falta). */
function findOpenIssue(repo) {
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
  const list = run('gh', [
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
  ]).out;
  return JSON.parse(list || '[]')[0];
}

/** Crea o actualiza el issue cuando hay atraso. */
function reportDrift(repo, found, body) {
  if (found) {
    run('gh', ['issue', 'edit', String(found.number), '--repo', repo, '--body', body]);
    console.log(`[mfe-drift] issue #${found.number} actualizado.`);
    return;
  }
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

/** Cierra el issue abierto (si lo hay) cuando ya no hay atraso. */
function closeIfClean(repo, found) {
  if (!found) {
    console.log('[mfe-drift] sin atraso y sin issue abierto.');
    return;
  }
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
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  const rows = collectRows();
  const drift = computeDrift(rows);
  console.log(`[mfe-drift] ${rows.length} combinaciones revisadas, ${drift.length} con atraso.`);
  const body = renderIssueBody(drift, new Date().toISOString().slice(0, 10));
  if (dryRun) {
    console.log(drift.length ? body : 'Sin atraso: se cerraría el issue.');
    return;
  }
  const repo = process.env.GITHUB_REPOSITORY;
  const found = findOpenIssue(repo);
  if (drift.length > 0) reportDrift(repo, found, body);
  else closeIfClean(repo, found);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
