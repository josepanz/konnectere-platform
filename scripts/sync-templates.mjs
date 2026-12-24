#!/usr/bin/env node
// Copia/actualiza las plantillas de Konnectere en un repo destino.
// Uso: node scripts/sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--mfe] [--shell] [--migrate] [--proxy] [--scaffold] [--dry-run]
//   --proxy  el repo es un BFF proxy (sin Prisma): agrega el esqueleto de templates/bff-proxy (solo si falta)
//   --scaffold  (con --kind web --mfe) agrega el esqueleto de un MFE vacío de templates/mfe-web (solo si falta),
//            listo para `knx:crud --out`
//   --mfe    el repo es un MFE (kind lib|web): agrega mfe-notify.yml y scripts/mfe/notify.mjs (ADR 0011)
//   --shell  el repo es el shell (kind web): agrega mfe-bump.yml, mfe-refresh.yml, mfe-drift-report.yml, mfe-promote.yml, platform-verify.yml y scripts/mfe/* (ADR 0015)
// docs/CONTRIBUTING.md usa bloques `<!-- konnectere:if mfe|shell -->...<!-- konnectere:end -->` según --mfe/--shell.
// --migrate (o detección automática) activa los bloques `# konnectere:if migrate` de las plantillas y el componente k8s
// `migrate` (Job de migraciones de Prisma, ADR 0013). Se detecta si el Dockerfile destino tiene el target `migrate`
// o si existe un `job-migrate.yaml` bajo k8s/.
// Los archivos de destino que contengan el marcador `konnectere:keep` (o `<name>:keep`) NO se sobrescriben.
// Identidad: si el destino tiene `konnectere.config.json` / `platform.config.json` (scope, owner, registry, nombre) las
// plantillas se escriben ya renombradas; sin archivo, el resultado es el del ecosistema original.
// `.agents/rules/architecture.md` es de dominio: sólo se crea si no existe (CREATE_ONLY_FILES).
// Las entradas con tercer elemento `'create-only'` sólo se crean si no existen (ej. .npmrc, pnpm-workspace.yaml).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './mfe/config.mjs';
import { templateVars } from './lib/template-vars.mjs';
import { isOriginalIdentity, renameText, withUpstreamScope } from './lib/identity.mjs';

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
    else if (arg === '--proxy') args.proxy = true;
    else if (arg === '--scaffold') args.scaffold = true;
    else rest.push(arg);
  }
  args.target = rest[0];
  return args;
}

const WF = 'github/workflows';
const GH_WF = '.github/workflows';
const MFE_LIB = '../scripts/mfe/lib.mjs';
const MFE_LIB_DEST = 'scripts/mfe/lib.mjs';
const PNPM_WS = 'pnpm-workspace.yaml';
const CREATE_ONLY = 'create-only';
const DEPENDABOT = 'github/dependabot.yml';
const DEPENDABOT_DEST = '.github/dependabot.yml';

const COMMON = [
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
  ['gitlab/extensions.yml', '.gitlab/ci/extensions.yml', CREATE_ONLY],
  ['../scripts/check-forbidden.mjs', 'scripts/check-forbidden.mjs'],
  ['agents/AGENTS.md', 'AGENTS.md'],
  ['agents/.agents', '.agents'],
  ['repo/.npmrc', '.npmrc', CREATE_ONLY],
  [`${WF}/dependabot-auto-merge.yml`, `${GH_WF}/dependabot-auto-merge.yml`],
  // Seguridad en CI (ADR 0014): el workflow se sobrescribe; la configuración es del repo y sólo se crea si falta.
  [`${WF}/security.yml`, `${GH_WF}/security.yml`],
  ['repo/.gitleaks.toml', '.gitleaks.toml', CREATE_ONLY],
  ['repo/.trivyignore', '.trivyignore', CREATE_ONLY],
  ['repo/.jscpd.json', '.jscpd.json', CREATE_ONLY],
  ['repo/sonar-project.properties', 'sonar-project.properties', CREATE_ONLY],
];
const BUNDLE = [
  ['../scripts/check-bundle-size.mjs', 'scripts/check-bundle-size.mjs'],
  ['repo/bundle-budget.json', 'bundle-budget.json', CREATE_ONLY],
];
// `lib.mjs` y el resto del mecanismo MFE leen la identidad de `config.mjs` (y de la raíz del repo).
const MFE_CONFIG = [['../scripts/mfe/config.mjs', 'scripts/mfe/config.mjs']];
const MFE_FILES = [
  [`${WF}/mfe-notify.yml`, `${GH_WF}/mfe-notify.yml`],
  ['gitlab/mfe-notify.yml', '.gitlab/ci/mfe-notify.yml'],
  ['../scripts/mfe/notify.mjs', 'scripts/mfe/notify.mjs'],
  [MFE_LIB, MFE_LIB_DEST],
  ...MFE_CONFIG,
];
const SHELL_FILES = [
  [`${WF}/mfe-bump.yml`, `${GH_WF}/mfe-bump.yml`],
  [`${WF}/mfe-refresh.yml`, `${GH_WF}/mfe-refresh.yml`],
  [`${WF}/mfe-drift-report.yml`, `${GH_WF}/mfe-drift-report.yml`],
  [`${WF}/platform-verify.yml`, `${GH_WF}/platform-verify.yml`],
  [`${WF}/mfe-promote.yml`, `${GH_WF}/mfe-promote.yml`],
  ['gitlab/mfe-bump.yml', '.gitlab/ci/mfe-bump.yml'],
  ['gitlab/mfe-promote.yml', '.gitlab/ci/mfe-promote.yml'],
  ['../scripts/mfe/bump.mjs', 'scripts/mfe/bump.mjs'],
  ['../scripts/mfe/drift.mjs', 'scripts/mfe/drift.mjs'],
  ['../scripts/mfe/promote.mjs', 'scripts/mfe/promote.mjs'],
  ['../scripts/mfe/channel-guard.mjs', 'scripts/mfe/channel-guard.mjs'],
  ['../scripts/mfe/cli.mjs', 'scripts/mfe/cli.mjs'],
  [MFE_LIB, MFE_LIB_DEST],
  ...MFE_CONFIG,
];

/** Archivos de las apps desplegables (web y bff): imagen, k8s y release. */
function appFiles(kind, migrate) {
  return [
    [`${WF}/docker.yml`, `${GH_WF}/docker.yml`],
    [`${WF}/deploy.yml`, `${GH_WF}/deploy.yml`],
    ['docker/.dockerignore', '.dockerignore'],
    ['k8s/base', 'k8s/base'],
    ['k8s/overlays', 'k8s/overlays'],
    ...(migrate && kind === 'bff' ? [['k8s/migrate', 'k8s/components/migrate']] : []),
    ['release/release.config.cjs', 'release.config.cjs'],
    [`${WF}/release-app.yml`, `${GH_WF}/release.yml`],
  ];
}

function libPlan(mfe) {
  return [
    [`${WF}/ci-lib.yml`, `${GH_WF}/ci.yml`],
    [`${WF}/release-lib.yml`, `${GH_WF}/release.yml`],
    ['release/release-lib.config.cjs', 'release.config.cjs'],
    ['../scripts/publish-with-retry.mjs', 'scripts/publish-with-retry.mjs'],
    [`${WF}/publish-npmjs.yml`, `${GH_WF}/publish-npmjs.yml`],
    ['repo/pnpm-workspace.lib.yaml', PNPM_WS, CREATE_ONLY],
    ['github/dependabot.lib.yml', DEPENDABOT_DEST],
    ...BUNDLE,
    ...(mfe ? MFE_FILES : []),
    ...COMMON,
  ];
}

function webPlan({ mfe, shell, migrate, scaffold }) {
  return [
    // MFE vacío (manifest, Vite, tsconfig, tests) para un módulo nuevo. Es del repo: solo se crea si falta.
    ...(scaffold ? [['mfe-web', '.', CREATE_ONLY]] : []),
    [`${WF}/ci-web.yml`, `${GH_WF}/ci.yml`],
    ['docker/Dockerfile.web', 'Dockerfile'],
    ['docker/nginx.conf', 'nginx.conf'],
    ['k8s/components', 'k8s/components'],
    ['repo/pnpm-workspace.web.yaml', PNPM_WS, CREATE_ONLY],
    [DEPENDABOT, DEPENDABOT_DEST],
    ...BUNDLE,
    ...(mfe ? MFE_FILES : []),
    ...(shell ? SHELL_FILES : []),
    ...appFiles('web', migrate),
    ...COMMON,
  ];
}

function bffPlan(migrate, proxy = false) {
  return [
    [`${WF}/ci-bff.yml`, `${GH_WF}/ci.yml`],
    // Postgres real sin skips (auditoría de datos). Un archivo con `konnectere:keep` no se pisa.
    [`${WF}/integration.yml`, `${GH_WF}/integration.yml`],
    ['docker/Dockerfile.bff', 'Dockerfile'],
    ['repo/pnpm-workspace.bff.yaml', PNPM_WS, CREATE_ONLY],
    [DEPENDABOT, DEPENDABOT_DEST],
    ...appFiles('bff', migrate && !proxy),
    // BFF proxy (sin Prisma): esqueleto Nest + bff-kit. Es del repo: solo se crea si falta.
    ...(proxy ? [['bff-proxy', '.', CREATE_ONLY]] : []),
    ...COMMON,
  ];
}

/** Devuelve [rutaPlantilla (relativa a templates/), rutaDestino (relativa al repo)] por tipo de repo. */
function checkPlanFlags(kind, { mfe, shell, proxy, scaffold }) {
  if (proxy && kind !== 'bff') throw new Error('--proxy sólo aplica a --kind bff');
  if (scaffold && (kind !== 'web' || !mfe))
    throw new Error('--scaffold sólo aplica a --kind web --mfe');
  if (mfe && kind === 'bff') throw new Error('--mfe sólo aplica a --kind lib|web');
  if (shell && kind !== 'web') throw new Error('--shell sólo aplica a --kind web');
  if (mfe && shell) throw new Error('--mfe y --shell son excluyentes');
}

export function planFor(
  kind,
  { mfe = false, shell = false, migrate = false, proxy = false, scaffold = false } = {},
) {
  checkPlanFlags(kind, { mfe, shell, proxy, scaffold });
  switch (kind) {
    case 'lib':
      return libPlan(mfe);
    case 'web':
      return webPlan({ mfe, shell, migrate, scaffold });
    case 'bff':
      return bffPlan(migrate, proxy);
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

const YAML_IF = /^[ \t]*# konnectere:if (migrate|mfe|shell)\s*$/;
const YAML_END = /^[ \t]*# konnectere:end\s*$/;

/** Bloques `# konnectere:if <cond>` ... `# konnectere:end`: se conservan (sin marcadores) sólo si la condición se cumple. */
function applyLineConditionals(content, flags) {
  const out = [];
  let keep = null; // null fuera de un bloque; true/false dentro
  for (const line of content.split(/(?<=\n)/)) {
    const open = YAML_IF.exec(line);
    if (keep === null && open) keep = Boolean(flags[open[1]]);
    else if (keep !== null && YAML_END.test(line)) keep = null;
    else if (keep !== false) out.push(line);
  }
  return out.join('');
}

/**
 * Resuelve bloques condicionales `<!-- konnectere:if mfe|shell --> ... <!-- konnectere:end -->` (Markdown) y
 * `# konnectere:if migrate|mfe|shell` ... `# konnectere:end` (YAML): el bloque se conserva (sin los marcadores) sólo si la
 * condición se cumple; si no, se elimina (en Markdown, junto con la línea en blanco que lo precede).
 */
const MD_IF = '<!-- konnectere:if ';
const MD_END = '<!-- konnectere:end -->';
const MD_CONDITIONS = new Set(['mfe', 'shell']);

function oneTrailingNewline(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '\n') end -= 1;
  return `${text.slice(0, end)}\n`;
}

/** Bloques Markdown `<!-- konnectere:if mfe|shell -->` ... `<!-- konnectere:end -->` (con el salto de línea que los rodea). */
function applyMarkdownConditionals(content, flags) {
  let out = '';
  let cursor = 0;
  for (;;) {
    const start = content.indexOf(MD_IF, cursor);
    const headerEnd = start === -1 ? -1 : content.indexOf(' -->\n', start);
    const cond = headerEnd === -1 ? '' : content.slice(start + MD_IF.length, headerEnd);
    const end = MD_CONDITIONS.has(cond) ? content.indexOf(MD_END, headerEnd) : -1;
    if (end === -1) return out + content.slice(cursor);
    const before = content.slice(cursor, start);
    out += before.endsWith('\n') ? before.slice(0, -1) : before;
    if (flags[cond]) out += oneTrailingNewline(content.slice(headerEnd + ' -->\n'.length, end));
    cursor = end + MD_END.length;
    if (content[cursor] === '\n') cursor += 1;
  }
}

export function applyConditionals(content, flags) {
  return applyLineConditionals(applyMarkdownConditionals(content, flags), flags);
}

/** Nombre del repo: del remote `origin` si existe (el clon puede llamarse distinto), si no del directorio. */
export function inferRepoName(target) {
  const r = spawnSync('git', ['-C', target, 'remote', 'get-url', 'origin'], { encoding: 'utf8' });
  if (r.status === 0) {
    const last =
      r.stdout
        .trim()
        .split(/[/:\\]/)
        .filter(Boolean)
        .pop() ?? '';
    const name = last.endsWith('.git') ? last.slice(0, -4) : last;
    if (name) return name;
  }
  return basename(resolve(target));
}

/**
 * Id del módulo (`/api/<modulo>/v1`) del repo destino. Orden: `--module` explícito, `ARG MODULE_ID` del Dockerfile
 * ya existente en el destino (si no es el valor de la plantilla), y por último el nombre del repo
 * (`konnectere-<modulo>`, con sufijo `-bff`/`-web` opcional, ej. `konnectere-content`).
 */
export function resolveModule(target, repoName, explicit, prefix = 'konnectere') {
  if (explicit) return explicit;
  const dockerfile = join(target, 'Dockerfile');
  if (existsSync(dockerfile)) {
    const declared = /^ARG MODULE_ID=([a-z0-9]+)\s*$/m.exec(readFileSync(dockerfile, 'utf8'))?.[1];
    if (declared && declared !== 'mod') return declared;
  }
  return new RegExp(`^${prefix}-([a-z0-9]+)(?:-(?:bff|web))?$`).exec(repoName)?.[1];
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
  { name, module, mfe = false, shell = false, migrate = false, config },
) {
  let out = applyConditionals(content, { mfe, shell, migrate });
  if (name) out = out.replaceAll('{{REPO_NAME}}', name);
  if (module) out = out.replaceAll('{{MODULE}}', module);
  for (const [token, value] of Object.entries(templateVars(module)))
    out = out.replaceAll(token, value);
  if (relPath.startsWith('k8s')) {
    if (name) {
      out = out
        .replace(/(?<=[nN]ame: )app(?=[-\s},]|$)/gm, name)
        .replace(/(?<=image: )app(-migrate)?$/gm, (_m, suffix) => `${name}${suffix ?? ''}`)
        .replace(/ghcr\.io\/josepanz\/app\b/g, `${config.imageRegistry}/${name}`);
    }
    if (module) out = out.replaceAll('/api/mod/', `/api/${module}/`);
  }
  if (module && relPath.startsWith('.github/workflows/'))
    out = out.replaceAll('/api/mod/', `/api/${module}/`);
  if (module && relPath === 'Dockerfile')
    out = out.replace('ARG MODULE_ID=mod', `ARG MODULE_ID=${module}`);
  return withUpstreamScope(renameText(out, config, { relPath }), relPath, config);
}

/** ¿La plantilla no debe pisar el archivo destino? (create-only, k8s del shell, marcador keep). */
function isKept({ mode, relPosix, dest, shell, config }) {
  if (!existsSync(dest)) return false;
  // En el shell, k8s/ lleva overlays, components e ingress propios: sólo se crea si falta.
  const shellK8s = shell && relPosix.startsWith('k8s/');
  if (mode === CREATE_ONLY || shellK8s || CREATE_ONLY_FILES.includes(relPosix)) return true;
  const current = readFileSync(dest, 'utf8');
  return current.includes(KEEP_MARKER) || current.includes(`${config.name}:keep`);
}

/** Archivos [origen, rutaRelativaDestino] de una entrada del plan (un archivo o un directorio). */
function expandEntry(from, to) {
  const source = join(templatesDir, from);
  if (!statSync(source).isDirectory()) return [[source, to]];
  return [...walk(source)].map((file) => [file, join(to, relative(source, file))]);
}

const INTEGRATION_WF = `${GH_WF}/integration.yml`;
const PLATFORM_VERIFY = `${GH_WF}/platform-verify.yml`;

/** ¿El package.json del destino define el script `test:integration`? */
function hasIntegrationScript(target) {
  try {
    const pkg = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
    return typeof pkg?.scripts?.['test:integration'] === 'string';
  } catch {
    return false;
  }
}

/** `integration.yml` solo se agrega a un bff que define `test:integration`. */
function omitIntegration({ kind, relPosix, target }) {
  return kind === 'bff' && relPosix === INTEGRATION_WF && !hasIntegrationScript(target);
}

/** Motivo por el que una plantilla no se copia al destino (o `undefined` si se copia). */
function omissionReason({ kind, relPosix, target, config }) {
  if (omitIntegration({ kind, relPosix, target }))
    return 'integration.yml omitido: falta el script test:integration';
  if (!isOriginalIdentity(config) && relPosix === PLATFORM_VERIFY)
    return 'platform-verify.yml omitido: solo aplica al ecosistema original';
  return undefined;
}

/** Valida el destino y resuelve el módulo; el módulo es obligatorio en bff (marcador `/api/mod/`). */
function identityOf({ target, kind, name, module, config, virtual, scaffold }) {
  if (!virtual && !existsSync(target)) throw new Error(`No existe el destino: ${target}`);
  const repoName = name ?? inferRepoName(target);
  const moduleId = resolveModule(target, repoName, module, config.name);
  if ((kind === 'bff' || scaffold) && !moduleId)
    throw new Error(
      `No se pudo inferir el módulo de "${repoName}": pasar --module <id> (la plantilla usa /api/mod/ como marcador)`,
    );
  return { repoName, moduleId };
}

/**
 * Calcula los archivos que se escribirían: `{ files: [{ rel, content }], kept, skipped }`. Con `virtual` el destino no tiene
 * por qué existir (instanciado en memoria): nada se considera "conservado" y la `config` se pasa explícita.
 */
export function planSync({
  target,
  kind,
  name,
  module,
  mfe = false,
  shell = false,
  migrate,
  proxy = false,
  scaffold = false,
  virtual = false,
  config: givenConfig,
}) {
  const config = givenConfig ?? loadConfig(target);
  const { repoName, moduleId } = identityOf({
    target,
    kind,
    name,
    module,
    config,
    virtual,
    scaffold,
  });
  const files = [];
  const kept = [];
  const skipped = [];
  const withMigrate = kind === 'bff' && !proxy && (migrate ?? (!virtual && detectMigrate(target)));
  const ctx = { name: repoName, module: moduleId, mfe, shell, migrate: withMigrate, config };

  const flags = { mfe, shell, migrate: withMigrate, proxy, scaffold };
  for (const [from, to, mode] of planFor(kind, flags)) {
    for (const [file, rel] of expandEntry(from, to)) {
      const relPosix = rel.split('\\').join('/');
      const omitted = omissionReason({ kind, relPosix, target, config });
      if (omitted) {
        skipped.push({ file: relPosix, reason: omitted });
        continue;
      }
      if (isKept({ mode, relPosix, dest: join(target, rel), shell, config })) {
        kept.push(relPosix);
        continue;
      }
      files.push({
        rel: relPosix,
        content: personalize(readFileSync(file, 'utf8'), relPosix, ctx),
      });
    }
  }
  return { files, kept, skipped };
}

/** Copia las plantillas al destino. Devuelve las rutas escritas y las conservadas (keep / create-only). */
export function sync({ dryRun = false, ...options }) {
  const { files, kept, skipped } = planSync(options);
  if (!dryRun) {
    for (const { rel, content } of files) {
      const dest = join(options.target, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content);
    }
  }
  return { written: files.map((f) => f.rel), kept, skipped };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.target || !args.kind) {
    console.error(
      'Uso: sync-templates.mjs <repoPath> --kind web|lib|bff [--name <repo>] [--module <id>] [--mfe] [--shell] [--migrate] [--proxy] [--scaffold] [--dry-run]',
    );
    process.exit(2);
  }
  try {
    const { written, kept, skipped } = sync({ ...args, target: resolve(args.target) });
    console.log(
      `${args.dryRun ? '[dry-run] ' : ''}${written.length} archivo(s) escritos, ${kept.length} conservados (${KEEP_MARKER}).`,
    );
    for (const f of kept) console.log(`  conservado: ${f}`);
    for (const f of skipped) console.log(`  AVISO: ${f.reason} (package.json del repo destino)`);
  } catch (error) {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
