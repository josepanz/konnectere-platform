// Lectura del origen, transformación (renombrado) y verificación de restos de los repos instanciados.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { importBrand } from '../knx-brand.mjs';
import { names, registeredAliases, removeFromRegistry, removeSource } from '../mfe/cli.mjs';
import { ORIGINAL_BRAND as BRAND, ORIGINAL_OWNER as OWNER } from '../mfe/config.mjs';
import { authEnv, patchConfigMap, renderDecisions, renderEnvTemplate } from './choices.mjs';
import {
  BINARY_EXT,
  CODE_FILE,
  CONFIG_OUT,
  ENV_TEMPLATE,
  EXCLUDED_DIRS,
  EXCLUDED_FILES,
  FIND,
  INITIAL_VERSION,
  LIBS,
  PLATFORM_EXCLUDED,
} from './instantiate-constants.mjs';
import { renamePath, renameText, withUpstreamScope } from './identity.mjs';
import { wireShell } from './shell-wiring.mjs';

// ---------------------------------------------------------------- lectura del origen

/** Archivos de un repo origen: `{ rel (posix), abs, mode }`, sin artefactos, secretos ni lockfiles. */
export function listSourceFiles(root, { platform = false } = {}) {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name) && !entry.name.startsWith('dist')) visit(abs);
        continue;
      }
      if (!entry.isFile() || isExcludedFile(entry.name)) continue;
      const rel = relative(root, abs).split(sep).join('/');
      if (platform && PLATFORM_EXCLUDED.has(rel)) continue;
      out.push({ rel, abs, mode: statSync(abs).mode });
    }
  };
  visit(root);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function isExcludedFile(name) {
  if (EXCLUDED_FILES.has(name) || name.endsWith('.pdf') || name.endsWith('.tsbuildinfo'))
    return true;
  if (name === `${BRAND}.config.json` || name === CONFIG_OUT || name.endsWith('.log')) return true;
  return (name === '.env' || name.startsWith('.env.')) && !ENV_TEMPLATE.test(name);
}

const isBinary = (rel, data) =>
  BINARY_EXT.has(rel.slice(rel.lastIndexOf('.')).toLowerCase()) || data.includes(0);

// ---------------------------------------------------------------- transformación

function techPrefixRules(prefix) {
  const upper = prefix.toUpperCase();
  return [
    [/\bknx(?=[_.:-])/g, prefix],
    [/\bKNX(?=_)/g, upper],
    [/__KNX_/g, `__${upper}_`],
    [/\bKNX_/g, `${upper}_`],
  ];
}

const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** Dependencias propias a la versión inicial y, en el shell, sin los MFEs que no se eligieron. */
function rewriteDeps(deps, ownPrefix, removed) {
  const out = {};
  for (const [alias, spec] of Object.entries(deps)) {
    if (removed.has(alias)) continue;
    const own = typeof spec === 'string' && spec.startsWith(ownPrefix);
    out[alias] = own ? `${spec.slice(0, spec.lastIndexOf('@'))}@${INITIAL_VERSION}` : spec;
  }
  return out;
}

export function transformPackageJson(text, ctx, repo) {
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    return text;
  }
  if (typeof pkg.version === 'string' && pkg.version !== '0.0.0') pkg.version = INITIAL_VERSION;
  const ownPrefix = `npm:${ctx.config.scope}/${ctx.config.packagePrefix}`;
  const removed = repo.kind === 'shell' ? ctx.removedAliases : new Set();
  for (const field of DEP_FIELDS) {
    if (pkg[field]) pkg[field] = rewriteDeps(pkg[field], ownPrefix, removed);
  }
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** Alias `<aliasScope>/<id>-web` registrados en el shell cuyo MFE no está entre los módulos elegidos. */
function unselectedAliases(sources, ctx) {
  const selected = new Set(ctx.modules.filter((m) => m.endsWith('-web')));
  const found = new Set();
  const registry = sources['src/modules/registry.ts'];
  if (registry) {
    for (const alias of registeredAliases(registry, ctx.config)) {
      const id = alias.slice(ctx.config.aliasScope.length + 1);
      if (!selected.has(id)) found.add(alias);
    }
  }
  return found;
}

function transformShellFile(rel, text, ctx) {
  if (rel === 'src/modules/registry.ts' || rel === 'src/app.css') {
    let out = text;
    for (const alias of ctx.removedAliases) {
      const n = names(alias.slice(ctx.config.aliasScope.length + 1), ctx.config);
      out = rel === 'src/app.css' ? removeSource(out, n.alias) : removeFromRegistry(out, n);
    }
    return out;
  }
  return text;
}

/**
 * Transforma un repo origen en memoria. `files`: [{ rel, data: Buffer }]. Devuelve [{ rel, data, binary }] con las rutas
 * y el contenido ya renombrados, más el `platform.config.json` y un CHANGELOG nuevo.
 */
export function transformRepo({ repo, files, ctx }) {
  const { config } = ctx;
  const texts = Object.fromEntries(
    files.filter((f) => !isBinary(f.rel, f.data)).map((f) => [f.rel, f.data.toString('utf8')]),
  );
  const renamedSources = Object.fromEntries(
    Object.entries(texts).map(([rel, text]) => [rel, renameText(text, config, { relPath: rel })]),
  );
  const repoCtx = {
    ...ctx,
    removedAliases: repo.kind === 'shell' ? unselectedAliases(renamedSources, ctx) : new Set(),
  };
  const out = files.map(({ rel, data, mode }) => {
    const target = renamePath(rel, config);
    if (isBinary(rel, data)) return { rel: target, data, binary: true, mode };
    let text = renamedSources[rel];
    text = withUpstreamScope(text, rel, config);
    if (ctx.techPrefix) {
      for (const [pattern, replacement] of techPrefixRules(ctx.techPrefix))
        text = text.replace(pattern, replacement);
    }
    if (basename(rel) === 'package.json') text = transformPackageJson(text, repoCtx, repo);
    if (repo.kind === 'shell') text = transformShellFile(rel, text, repoCtx);
    return { rel: target, data: Buffer.from(text, 'utf8'), binary: false, mode };
  });
  if (repo.kind === 'shell') wireNewModules(out, ctx);
  out.push({
    rel: CONFIG_OUT,
    data: Buffer.from(`${JSON.stringify(configFile(ctx, repo.module), null, 2)}\n`),
    binary: false,
  });
  out.push(...choiceArtifacts(out, repo, ctx));
  out.push({
    rel: 'CHANGELOG.md',
    data: Buffer.from('# Changelog\n\nLas versiones y notas las genera semantic-release.\n'),
    binary: false,
  });
  return out;
}

/** Módulos nuevos (sin repo de origen) que el shell tiene que conocer: BFF proxy `<id>-bff` y MFE `<id>-web`. */
export function newModules(ctx) {
  const selected = ctx.selected ?? ctx.modules ?? [];
  const bffs = Object.entries(ctx.choices?.bffs ?? {})
    .filter(([m, b]) => b.mode === 'proxy' && selected.includes(m))
    .map(([m]) => ({ id: m.replace(/-bff$/, ''), port: ctx.devPorts?.[m] }));
  const webs = selected.filter((m) => ctx.newWebs?.includes(m)).map((m) => m.replace(/-web$/, ''));
  return { bffs, webs };
}

/** Cablea en el shell (en memoria) los BFF proxy y MFE nuevos: proxy de Vite, Ingress y registro del MFE. */
function wireNewModules(out, ctx) {
  const texts = Object.fromEntries(
    out.filter((f) => !f.binary).map((f) => [f.rel, f.data.toString('utf8')]),
  );
  const { files } = wireShell(texts, { ...newModules(ctx), config: ctx.config });
  for (const f of out) if (files[f.rel] !== undefined) f.data = Buffer.from(files[f.rel], 'utf8');
}

const isUrl = (text) => /^https?:\/\//i.test(String(text));

/** Rutas absolutas de insumos (`brand.tokens`, `bffs.<id>.openapi`) → relativas a `dir` (con `/`); URLs sin cambios. */
export function portableChoices(choices, dir) {
  if (!choices || !dir) return choices;
  const rel = (p) =>
    p && !isUrl(p) && isAbsolute(p) ? relative(dir, p).split(sep).join('/') || '.' : p;
  const next = structuredClone(choices);
  if (next.brand?.tokens) next.brand.tokens = rel(next.brand.tokens);
  for (const bff of Object.values(next.bffs ?? {})) if (bff.openapi) bff.openapi = rel(bff.openapi);
  return next;
}

export function configFile(
  { config, mode, upstreamVersion: version, choices, pending, selected, dest },
  module,
) {
  const { upstream, ...own } = config;
  const base = mode === 'fork' ? own : { ...own, upstream: { ...upstream, version } };
  const dir = dest ? join(dest, `${config.name}-${module}`) : undefined;
  return {
    ...base,
    module,
    mode,
    modules: selected,
    choices: portableChoices(choices, dir),
    ...(pending?.length ? { pending } : {}),
  };
}

/** Artefactos de las elecciones: .env.template y ConfigMap de auth-bff, documento de decisiones. */
function choiceArtifacts(output, repo, ctx) {
  const extra = [];
  const decisions = renderDecisions(ctx.choices, { name: ctx.config.name, mode: ctx.mode });
  extra.push({
    rel: 'docs/decisiones-instalacion.md',
    data: Buffer.from(decisions),
    binary: false,
  });
  if (repo.module === 'shell' && ctx.choices.brand.tokens) {
    // Marca de la instancia: `brand/brand.json` válido para `brandFromConfig` (ver docs/guide/kit-sistemas.md).
    const { brand } = importBrand(
      JSON.parse(readFileSync(resolve(ctx.choices.brand.tokens), 'utf8')),
      {
        id: ctx.config.name,
        name: ctx.config.displayName,
      },
    );
    extra.push({
      rel: 'brand/brand.json',
      data: Buffer.from(`${JSON.stringify(brand, null, 2)}\n`),
      binary: false,
    });
  }
  if (repo.module === 'auth-bff') {
    const env = authEnv(ctx.choices);
    // El .env.template del repo copiado conserva sus variables base (DATABASE_URL, REDIS_URL, SESSION_*...): solo se
    // inserta/actualiza el bloque administrado, igual que knx:config.
    const current = output.find((f) => f.rel === '.env.template');
    const rendered = Buffer.from(
      renderEnvTemplate(current ? current.data.toString('utf8') : '', env),
    );
    if (current) current.data = rendered;
    else extra.push({ rel: '.env.template', data: rendered, binary: false });
    const map = output.find((f) => f.rel === 'k8s/base/configmap.yaml');
    if (map)
      map.data = Buffer.from(
        patchConfigMap(
          map.data.toString('utf8'),
          env.config.filter(([k]) => k !== 'PERMISSIONS_MAP'),
        ),
      );
  }
  return extra;
}

// ---------------------------------------------------------------- verificación de restos

/** Quita de una línea lo que el modo consume permite conservar (dependencias declaradas del upstream). */
function allowedTokens(line, rel, { strict, consume }) {
  if (strict || !consume) return line;
  let out = line
    .replace(new RegExp(`@${OWNER}/${BRAND}-(?:${LIBS})(?![a-z0-9-])`, 'g'), '')
    .replace(new RegExp(`@${BRAND}/(?:${LIBS})(?![a-z0-9-])`, 'g'), '');
  if (CODE_FILE.test(rel))
    out = out.replace(
      new RegExp(`\\b${BRAND.charAt(0).toUpperCase()}${BRAND.slice(1)}[A-Z][A-Za-z0-9]*`, 'g'),
      '',
    );
  const base = basename(rel);
  if (base === '.npmrc' || base === 'pnpm-workspace.yaml') out = out.replaceAll(`@${OWNER}`, '');
  return out;
}

/**
 * Busca restos del nombre original. `files`: [{ rel, data, binary }]. Devuelve `archivo:línea: texto` (o `archivo
 * (nombre)` para rutas). En consume, `platform.config.json` (bloque `upstream`) se permite entero.
 */
export function findLeftovers(files, { strict = false, consume = false } = {}) {
  const found = [];
  for (const { rel, data, binary } of files) {
    if (FIND.test(rel)) found.push(`${rel} (nombre de archivo)`);
    if (binary || (!strict && consume && rel === CONFIG_OUT)) continue;
    const text = data.toString('utf8');
    const lines = (rel === CONFIG_OUT ? withoutInputs(text) : text).split('\n');
    lines.forEach((line, index) => {
      if (FIND.test(allowedTokens(line, rel, { strict, consume }))) {
        found.push(`${rel}:${index + 1}: ${line.trim().slice(0, 120)}`);
      }
    });
  }
  return found;
}

/**
 * `platform.config.json` sin las rutas de insumos (`brand.tokens`, `bffs.<id>.openapi`): son datos del usuario (dónde
 * tiene sus archivos), no restos del ecosistema. Se reemplazan por un marcador conservando las líneas.
 */
function withoutInputs(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  const choices = parsed.choices;
  if (choices?.brand?.tokens) choices.brand.tokens = '<insumo>';
  for (const bff of Object.values(choices?.bffs ?? {})) if (bff.openapi) bff.openapi = '<insumo>';
  return JSON.stringify(parsed, null, 2);
}

/** Lee un árbol ya escrito (para la verificación final en disco). */
export function readTree(root) {
  return walkAll(root).map((abs) => {
    const data = readFileSync(abs);
    const rel = relative(root, abs).split(sep).join('/');
    return { rel, data, binary: isBinary(rel, data) };
  });
}

function walkAll(root) {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '.git' && entry.name !== 'node_modules') visit(abs);
      } else if (entry.isFile()) out.push(abs);
    }
  };
  visit(root);
  return out;
}
