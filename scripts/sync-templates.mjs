#!/usr/bin/env node
// Copia/actualiza las plantillas de Konnectere en un repo destino.
// Uso: node scripts/sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--dry-run]
// Los archivos de destino que contengan el marcador `konnectere:keep` NO se sobrescriben.
// Las entradas con tercer elemento `'create-only'` sólo se crean si no existen (ej. .npmrc, pnpm-workspace.yaml).
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEEP_MARKER = 'konnectere:keep';
const templatesDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'templates');

function parseArgs(argv) {
  const args = { dryRun: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--kind') args.kind = argv[++i];
    else if (arg === '--name') args.name = argv[++i];
    else if (arg === '--module') args.module = argv[++i];
    else if (arg === '--dry-run') args.dryRun = true;
    else rest.push(arg);
  }
  args.target = rest[0];
  return args;
}

/** Devuelve [rutaPlantilla (relativa a templates/), rutaDestino (relativa al repo)] por tipo de repo. */
export function planFor(kind) {
  const common = [
    ['docs/CONTRIBUTING.md', 'CONTRIBUTING.md'],
    ['docs/CODE_OF_CONDUCT.md', 'CODE_OF_CONDUCT.md'],
    ['docs/SECURITY.md', 'SECURITY.md'],
    ['docs/LICENSE', 'LICENSE'],
    ['docs/CODEOWNERS', '.github/CODEOWNERS'],
    ['docs/.editorconfig', '.editorconfig'],
    ['docs/.gitattributes', '.gitattributes'],
    ['docs/.github', '.github'],
    ['docs/.gitlab', '.gitlab'],
    ['gitlab/.gitlab-ci.yml', '.gitlab-ci.yml'],
    ['../scripts/check-forbidden.mjs', 'scripts/check-forbidden.mjs'],
    ['agents/AGENTS.md', 'AGENTS.md'],
    ['agents/.agents', '.agents'],
    ['repo/.npmrc', '.npmrc', 'create-only'],
  ];
  const app = [
    ['github/workflows/docker.yml', '.github/workflows/docker.yml'],
    ['github/workflows/deploy.yml', '.github/workflows/deploy.yml'],
    ['docker/.dockerignore', '.dockerignore'],
    ['k8s/base', 'k8s/base'],
    ['k8s/overlays', 'k8s/overlays'],
    ['release/release.config.cjs', 'release.config.cjs'],
    ['github/workflows/release-app.yml', '.github/workflows/release.yml'],
  ];
  switch (kind) {
    case 'lib':
      return [
        ['github/workflows/ci-lib.yml', '.github/workflows/ci.yml'],
        ['github/workflows/release-lib.yml', '.github/workflows/release.yml'],
        ['release/release-lib.config.cjs', 'release.config.cjs'],
        ['../scripts/publish-with-retry.mjs', 'scripts/publish-with-retry.mjs'],
        ['repo/pnpm-workspace.lib.yaml', 'pnpm-workspace.yaml', 'create-only'],
        ...common,
      ];
    case 'web':
      return [
        ['github/workflows/ci-web.yml', '.github/workflows/ci.yml'],
        ['docker/Dockerfile.web', 'Dockerfile'],
        ['docker/nginx.conf', 'nginx.conf'],
        ['k8s/components', 'k8s/components'],
        ['repo/pnpm-workspace.web.yaml', 'pnpm-workspace.yaml', 'create-only'],
        ...app,
        ...common,
      ];
    case 'bff':
      return [
        ['github/workflows/ci-bff.yml', '.github/workflows/ci.yml'],
        ['docker/Dockerfile.bff', 'Dockerfile'],
        ['repo/pnpm-workspace.bff.yaml', 'pnpm-workspace.yaml', 'create-only'],
        ...app,
        ...common,
      ];
    default:
      throw new Error(`--kind inválido: ${String(kind)} (usar web|lib|bff)`);
  }
}

function* walk(path) {
  if (statSync(path).isDirectory()) {
    for (const entry of readdirSync(path)) yield* walk(join(path, entry));
  } else {
    yield path;
  }
}

function personalize(content, relPath, { name, module }) {
  let out = content;
  if (name) out = out.replaceAll('{{REPO_NAME}}', name);
  if (relPath.startsWith('k8s')) {
    if (name) {
      out = out
        .replace(/(?<=name: )app(?=[-\s},]|$)/gm, name)
        .replace(/(?<=image: )app$/gm, name)
        .replace(/ghcr\.io\/josepanz\/app\b/g, `ghcr.io/josepanz/${name}`);
    }
    if (module) out = out.replaceAll('/api/mod/', `/api/${module}/`);
  }
  if (module && relPath === 'Dockerfile')
    out = out.replace('ARG MODULE_ID=mod', `ARG MODULE_ID=${module}`);
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.target || !args.kind) {
    console.error(
      'Uso: sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--dry-run]',
    );
    process.exit(2);
  }
  const target = resolve(args.target);
  if (!existsSync(target)) throw new Error(`No existe el destino: ${target}`);
  const name = args.name ?? basename(target);
  const module = args.module ?? /^konnectere-([a-z0-9]+)-(?:bff|web)$/.exec(name)?.[1];
  const written = [];
  const kept = [];

  for (const [from, to, mode] of planFor(args.kind)) {
    const source = join(templatesDir, from);
    const files = statSync(source).isDirectory() ? [...walk(source)] : [source];
    for (const file of files) {
      const rel = statSync(source).isDirectory() ? join(to, relative(source, file)) : to;
      const dest = join(target, rel);
      const relPosix = rel.split('\\').join('/');
      if (mode === 'create-only' && existsSync(dest)) {
        kept.push(relPosix);
        continue;
      }
      if (existsSync(dest) && readFileSync(dest, 'utf8').includes(KEEP_MARKER)) {
        kept.push(relPosix);
        continue;
      }
      const content = personalize(readFileSync(file, 'utf8'), relPosix, { name, module });
      if (!args.dryRun) {
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, content);
      }
      written.push(relPosix);
    }
  }
  console.log(
    `${args.dryRun ? '[dry-run] ' : ''}${written.length} archivo(s) escritos, ${kept.length} conservados (${KEEP_MARKER}).`,
  );
  for (const f of kept) console.log(`  conservado: ${f}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
