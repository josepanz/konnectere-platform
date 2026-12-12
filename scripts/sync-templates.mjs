#!/usr/bin/env node
// Copia/actualiza las plantillas de Konnectere en un repo destino.
// Uso: node scripts/sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--mfe] [--shell] [--migrate] [--dry-run]
//   --mfe    el repo es un MFE (kind lib|web): agrega mfe-notify.yml y scripts/mfe/notify.mjs (ADR 0011)
//   --shell  el repo es el shell (kind web): agrega mfe-bump.yml, mfe-drift-report.yml, platform-verify.yml y scripts/mfe/*
// docs/CONTRIBUTING.md usa bloques `<!-- konnectere:if mfe|shell -->...<!-- konnectere:end -->` según --mfe/--shell.
// --migrate (o detección automática) activa los bloques `# konnectere:if migrate` de las plantillas y el componente k8s
// `migrate` (Job de migraciones de Prisma, ADR 0013). Se detecta si el Dockerfile destino tiene el target `migrate`
// o si existe un `job-migrate.yaml` bajo k8s/.
// Los archivos de destino que contengan el marcador `konnectere:keep` NO se sobrescriben.
// `.agents/rules/architecture.md` es de dominio: sólo se crea si no existe (CREATE_ONLY_FILES).
// Las entradas con tercer elemento `'create-only'` sólo se crean si no existen (ej. .npmrc, pnpm-workspace.yaml).
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEEP_MARKER = 'konnectere:keep';
// Archivos con reglas de dominio propias de cada repo: se crean si faltan, nunca se sobrescriben.
export const CREATE_ONLY_FILES = ['.agents/rules/architecture.md'];
const templatesDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'templates');

export function parseArgs(argv) {
  const args = { dryRun: false, mfe: false, shell: false };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--kind') args.kind = argv[++i];
    else if (arg === '--name') args.name = argv[++i];
    else if (arg === '--module') args.module = argv[++i];
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--mfe') args.mfe = true;
    else if (arg === '--shell') args.shell = true;
    else if (arg === '--migrate') args.migrate = true;
    else rest.push(arg);
  }
  args.target = rest[0];
  return args;
}

/** Devuelve [rutaPlantilla (relativa a templates/), rutaDestino (relativa al repo)] por tipo de repo. */
export function planFor(kind, { mfe = false, shell = false, migrate = false } = {}) {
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
    // Siempre debe existir al menos un archivo para el glob `include: local: .gitlab/ci/*.yml` (GitLab y gitlab-ci-local fallan sin coincidencias).
    ['gitlab/extensions.yml', '.gitlab/ci/extensions.yml', 'create-only'],
    ['../scripts/check-forbidden.mjs', 'scripts/check-forbidden.mjs'],
    ['agents/AGENTS.md', 'AGENTS.md'],
    ['agents/.agents', '.agents'],
    ['repo/.npmrc', '.npmrc', 'create-only'],
    ['github/workflows/dependabot-auto-merge.yml', '.github/workflows/dependabot-auto-merge.yml'],
    // Seguridad en CI (ADR 0014): el workflow se sobrescribe; la configuración es del repo y sólo se crea si falta.
    ['github/workflows/security.yml', '.github/workflows/security.yml'],
    ['repo/.gitleaks.toml', '.gitleaks.toml', 'create-only'],
    ['repo/.trivyignore', '.trivyignore', 'create-only'],
    ['repo/.jscpd.json', '.jscpd.json', 'create-only'],
    ['repo/sonar-project.properties', 'sonar-project.properties', 'create-only'],
  ];
  const bundle = [
    ['../scripts/check-bundle-size.mjs', 'scripts/check-bundle-size.mjs'],
    ['repo/bundle-budget.json', 'bundle-budget.json', 'create-only'],
  ];
  const mfeFiles = [
    ['github/workflows/mfe-notify.yml', '.github/workflows/mfe-notify.yml'],
    ['gitlab/mfe-notify.yml', '.gitlab/ci/mfe-notify.yml'],
    ['../scripts/mfe/notify.mjs', 'scripts/mfe/notify.mjs'],
    ['../scripts/mfe/lib.mjs', 'scripts/mfe/lib.mjs'],
  ];
  const shellFiles = [
    ['github/workflows/mfe-bump.yml', '.github/workflows/mfe-bump.yml'],
    ['github/workflows/mfe-drift-report.yml', '.github/workflows/mfe-drift-report.yml'],
    ['github/workflows/platform-verify.yml', '.github/workflows/platform-verify.yml'],
    ['gitlab/mfe-bump.yml', '.gitlab/ci/mfe-bump.yml'],
    ['../scripts/mfe/bump.mjs', 'scripts/mfe/bump.mjs'],
    ['../scripts/mfe/drift.mjs', 'scripts/mfe/drift.mjs'],
    ['../scripts/mfe/lib.mjs', 'scripts/mfe/lib.mjs'],
  ];
  if (mfe && kind === 'bff') throw new Error('--mfe sólo aplica a --kind lib|web');
  if (shell && kind !== 'web') throw new Error('--shell sólo aplica a --kind web');
  if (mfe && shell) throw new Error('--mfe y --shell son excluyentes');
  const app = [
    ['github/workflows/docker.yml', '.github/workflows/docker.yml'],
    ['github/workflows/deploy.yml', '.github/workflows/deploy.yml'],
    ['docker/.dockerignore', '.dockerignore'],
    ['k8s/base', 'k8s/base'],
    ['k8s/overlays', 'k8s/overlays'],
    ...(migrate && kind === 'bff' ? [['k8s/migrate', 'k8s/components/migrate']] : []),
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
        ['github/dependabot.lib.yml', '.github/dependabot.yml'],
        ...bundle,
        ...(mfe ? mfeFiles : []),
        ...common,
      ];
    case 'web':
      return [
        ['github/workflows/ci-web.yml', '.github/workflows/ci.yml'],
        ['docker/Dockerfile.web', 'Dockerfile'],
        ['docker/nginx.conf', 'nginx.conf'],
        ['k8s/components', 'k8s/components'],
        ['repo/pnpm-workspace.web.yaml', 'pnpm-workspace.yaml', 'create-only'],
        ['github/dependabot.yml', '.github/dependabot.yml'],
        ...bundle,
        ...(mfe ? mfeFiles : []),
        ...(shell ? shellFiles : []),
        ...app,
        ...common,
      ];
    case 'bff':
      return [
        ['github/workflows/ci-bff.yml', '.github/workflows/ci.yml'],
        ['docker/Dockerfile.bff', 'Dockerfile'],
        ['repo/pnpm-workspace.bff.yaml', 'pnpm-workspace.yaml', 'create-only'],
        ['github/dependabot.yml', '.github/dependabot.yml'],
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

/**
 * Resuelve bloques condicionales `<!-- konnectere:if mfe|shell --> ... <!-- konnectere:end -->` (Markdown) y
 * `# konnectere:if migrate|mfe|shell` ... `# konnectere:end` (YAML): el bloque se conserva (sin los marcadores) sólo si la
 * condición se cumple; si no, se elimina (en Markdown, junto con la línea en blanco que lo precede).
 */
export function applyConditionals(content, flags) {
  const md = /\n?<!-- konnectere:if (mfe|shell) -->\n([\s\S]*?)<!-- konnectere:end -->\n?/g;
  const yaml =
    /^[ \t]*# konnectere:if (migrate|mfe|shell)\r?\n([\s\S]*?)^[ \t]*# konnectere:end\r?\n/gm;
  return content
    .replace(md, (_m, cond, body) => (flags[cond] ? body.replace(/\n+$/, '\n') : ''))
    .replace(yaml, (_m, cond, body) => (flags[cond] ? body : ''));
}

/**
 * Id del módulo (`/api/<modulo>/v1`) del repo destino. Orden: `--module` explícito, `ARG MODULE_ID` del Dockerfile
 * ya existente en el destino (si no es el valor de la plantilla), y por último el nombre del repo
 * (`konnectere-<modulo>`, con sufijo `-bff`/`-web` opcional, ej. `konnectere-content`).
 */
export function resolveModule(target, repoName, explicit) {
  if (explicit) return explicit;
  const dockerfile = join(target, 'Dockerfile');
  if (existsSync(dockerfile)) {
    const declared = /^ARG MODULE_ID=([a-z0-9]+)\s*$/m.exec(readFileSync(dockerfile, 'utf8'))?.[1];
    if (declared && declared !== 'mod') return declared;
  }
  return /^konnectere-([a-z0-9]+)(?:-(?:bff|web))?$/.exec(repoName)?.[1];
}

/** El destino adopta las migraciones como Job si su Dockerfile tiene el target `migrate` o existe un job-migrate.yaml. */
export function detectMigrate(target) {
  const dockerfile = join(target, 'Dockerfile');
  if (
    existsSync(dockerfile) &&
    /^FROM\s.+\sAS\s+migrate\s*$/im.test(readFileSync(dockerfile, 'utf8'))
  )
    return true;
  const k8s = join(target, 'k8s');
  return existsSync(k8s) && [...walk(k8s)].some((f) => basename(f) === 'job-migrate.yaml');
}

function personalize(
  content,
  relPath,
  { name, module, mfe = false, shell = false, migrate = false },
) {
  let out = applyConditionals(content, { mfe, shell, migrate });
  if (name) out = out.replaceAll('{{REPO_NAME}}', name);
  if (relPath.startsWith('k8s')) {
    if (name) {
      out = out
        .replace(/(?<=[nN]ame: )app(?=[-\s},]|$)/gm, name)
        .replace(/(?<=image: )app(-migrate)?$/gm, (_m, suffix) => `${name}${suffix ?? ''}`)
        .replace(/ghcr\.io\/josepanz\/app\b/g, `ghcr.io/josepanz/${name}`);
    }
    if (module) out = out.replaceAll('/api/mod/', `/api/${module}/`);
  }
  if (module && relPath.startsWith('.github/workflows/'))
    out = out.replaceAll('/api/mod/', `/api/${module}/`);
  if (module && relPath === 'Dockerfile')
    out = out.replace('ARG MODULE_ID=mod', `ARG MODULE_ID=${module}`);
  return out;
}

/** Copia las plantillas al destino. Devuelve las rutas escritas y las conservadas (keep / create-only). */
export function sync({
  target,
  kind,
  name,
  module,
  dryRun = false,
  mfe = false,
  shell = false,
  migrate,
}) {
  if (!existsSync(target)) throw new Error(`No existe el destino: ${target}`);
  const repoName = name ?? basename(target);
  const moduleId = resolveModule(target, repoName, module);
  if (kind === 'bff' && !moduleId)
    throw new Error(
      `No se pudo inferir el módulo de "${repoName}": pasar --module <id> (la plantilla usa /api/mod/ como marcador)`,
    );
  const written = [];
  const kept = [];
  const withMigrate = kind === 'bff' && (migrate ?? detectMigrate(target));

  for (const [from, to, mode] of planFor(kind, { mfe, shell, migrate: withMigrate })) {
    const source = join(templatesDir, from);
    const files = statSync(source).isDirectory() ? [...walk(source)] : [source];
    for (const file of files) {
      const rel = statSync(source).isDirectory() ? join(to, relative(source, file)) : to;
      const dest = join(target, rel);
      const relPosix = rel.split('\\').join('/');
      // En el shell, k8s/ lleva overlays, components e ingress propios: sólo se crea si falta.
      const shellK8s = shell && relPosix.startsWith('k8s/');
      if (
        (mode === 'create-only' || shellK8s || CREATE_ONLY_FILES.includes(relPosix)) &&
        existsSync(dest)
      ) {
        kept.push(relPosix);
        continue;
      }
      if (existsSync(dest) && readFileSync(dest, 'utf8').includes(KEEP_MARKER)) {
        kept.push(relPosix);
        continue;
      }
      const content = personalize(readFileSync(file, 'utf8'), relPosix, {
        name: repoName,
        module: moduleId,
        mfe,
        shell,
        migrate: withMigrate,
      });
      if (!dryRun) {
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, content);
      }
      written.push(relPosix);
    }
  }
  return { written, kept };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.target || !args.kind) {
    console.error(
      'Uso: sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--mfe] [--shell] [--migrate] [--dry-run]',
    );
    process.exit(2);
  }
  const { written, kept } = sync({ ...args, target: resolve(args.target) });
  console.log(
    `${args.dryRun ? '[dry-run] ' : ''}${written.length} archivo(s) escritos, ${kept.length} conservados (${KEEP_MARKER}).`,
  );
  for (const f of kept) console.log(`  conservado: ${f}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
