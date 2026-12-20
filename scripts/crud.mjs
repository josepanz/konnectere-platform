#!/usr/bin/env node
// `pnpm knx:crud` — genera pantallas CRUD (MFE React + @konnectere/ui) y, opcional, las rutas del BFF proxy desde un OpenAPI.
//   pnpm knx:crud --openapi <archivo|url> --module <id> --resources <a,b|all> --out <repo web>
//     [--proxy [<repo proxy-bff | proxy-routes.yaml>]] [--lang es,en] [--base-path /<module>] [--upstream-prefix /api]
//     [--check] [--dry-run] [--force]
// Todo lo generado va a `<out>/src/generated/` con cabecera `knx:generated`; `<recurso>.overrides.tsx` se crea una vez y nunca
// se pisa. `--check` (CI) sale con código 1 si lo generado difiere de lo que hay en disco; sin `--openapi` relee las opciones
// guardadas en `src/generated/crud.config.json`. Ver docs/guide/crud.md.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { SUPPORTED_LANGS } from './lib/crud-messages.mjs';
import { buildModel } from './lib/crud-model.mjs';
import { loadOpenApi } from './lib/crud-openapi.mjs';
import { renderProxyRoutes } from './lib/crud-proxy.mjs';
import { planWeb } from './lib/crud-web.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_REL = 'src/generated/crud.config.json';
const MARK = 'knx:generated';
const VALUE_FLAGS = {
  '--openapi': 'openapi',
  '--module': 'module',
  '--resources': 'resources',
  '--out': 'out',
  '--lang': 'lang',
  '--base-path': 'basePath',
  '--upstream-prefix': 'upstreamPrefix',
};
const BOOL_FLAGS = { '--check': 'check', '--dry-run': 'dryRun', '--force': 'force' };

const hasValue = (next) => next !== undefined && !next.startsWith('--');

/** Lee un flag en `argv[i]`; devuelve cuántos argumentos consumió. */
function readFlag(args, flag, next) {
  if (VALUE_FLAGS[flag]) {
    if (!hasValue(next)) throw new Error(`${flag} requiere un valor`);
    args[VALUE_FLAGS[flag]] = next;
    return 2;
  }
  if (BOOL_FLAGS[flag]) {
    args[BOOL_FLAGS[flag]] = true;
    return 1;
  }
  if (flag !== '--proxy') throw new Error(`argumento desconocido: ${flag}`);
  args.proxy = hasValue(next) ? next : true;
  return args.proxy === true ? 1 : 2;
}

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length;) i += readFlag(args, argv[i], argv[i + 1]);
  return args;
}

const list = (text) =>
  String(text)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function checkIdentity(module, langs) {
  if (!module || !/^[a-z][a-z0-9-]*$/.test(module))
    throw new Error('--module <id> es obligatorio (minúsculas, dígitos y guiones)');
  const unknown = langs.filter((l) => !SUPPORTED_LANGS.includes(l));
  if (unknown.length)
    throw new Error(`--lang no soportado: ${unknown.join(', ')} (${SUPPORTED_LANGS.join(', ')})`);
}

/** Origen del OpenAPI: URL tal cual; archivo absoluto (para leer) y relativo al repo web (para guardar). */
function openapiSource(openapi, from, out) {
  if (/^https?:\/\//i.test(openapi)) return { openapi, openapiSaved: openapi };
  const absolute = resolve(from, openapi);
  return { openapi: absolute, openapiSaved: relative(out, absolute).replaceAll('\\', '/') };
}

/** Opciones efectivas: flags, o (con --check sin --openapi) las guardadas en crud.config.json del repo web. */
export function resolveOptions(args, { cwd = process.cwd() } = {}) {
  if (!args.out) throw new Error('falta --out <repo web>');
  const out = resolve(cwd, args.out);
  const savedPath = join(out, CONFIG_REL);
  const saved = existsSync(savedPath) ? JSON.parse(readFileSync(savedPath, 'utf8')) : {};
  const base = args.openapi ? {} : saved;
  const pick = (key) => args[key] ?? base[key];
  if (!pick('openapi')) throw new Error('falta --openapi <archivo|url>');
  const module = pick('module');
  const langs = list(pick('lang') ?? 'es,en');
  checkIdentity(module, langs);
  return {
    out,
    module,
    ...openapiSource(pick('openapi'), args.openapi ? cwd : out, out),
    resources: list(pick('resources') ?? 'all'),
    langs,
    defaultLang: langs[0],
    basePath: (pick('basePath') ?? `/${module}`).replace(/\/$/, ''),
    upstreamPrefix: pick('upstreamPrefix'),
    proxy: args.proxy ?? base.proxy,
    check: Boolean(args.check),
    dryRun: Boolean(args.dryRun),
    force: Boolean(args.force),
  };
}

const PARSERS = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
};

async function prettify(rel, content) {
  const parser = PARSERS[extname(rel)];
  if (!parser) return content;
  const config = (await resolveConfig(join(ROOT, 'package.json'))) ?? {};
  return format(content, { ...config, parser });
}

/** Dónde va `proxy-routes.yaml`: archivo dado, `<dir>/proxy-routes.yaml`, o (sin valor) dentro de src/generated del web. */
export function proxyTarget(options) {
  if (!options.proxy) return undefined;
  if (options.proxy === true) return join(options.out, 'src/generated/proxy-routes.yaml');
  const target = resolve(options.proxy);
  return /\.(ya?ml)$/i.test(target) ? target : join(target, 'proxy-routes.yaml');
}

function savedConfig(options) {
  return {
    $generated: `${MARK} — opciones de pnpm knx:crud (las usa --check)`,
    openapi: options.openapiSaved,
    module: options.module,
    resources: options.resources.join(','),
    lang: options.langs.join(','),
    basePath: options.basePath,
    ...(options.upstreamPrefix !== undefined ? { upstreamPrefix: options.upstreamPrefix } : {}),
    ...(options.proxy === true ? { proxy: true } : {}),
  };
}

/** Archivos a escribir `[{ path, content, generated }]` (rutas absolutas). */
export async function plan(options, { doc } = {}) {
  const openapi = doc ?? (await loadOpenApi(options.openapi));
  const model = buildModel(openapi, {
    resources: options.resources,
    upstreamPrefix: options.upstreamPrefix,
  });
  if (model.resources.length === 0) throw new Error('el OpenAPI no tiene recursos de primer nivel');
  const files = planWeb(model, options).map((f) => ({ ...f, path: join(options.out, f.rel) }));
  files.push({
    rel: CONFIG_REL,
    path: join(options.out, CONFIG_REL),
    content: JSON.stringify(savedConfig(options)),
    generated: true,
  });
  const proxy = proxyTarget(options);
  if (proxy) {
    const existing = existsSync(proxy) ? readFileSync(proxy, 'utf8') : undefined;
    files.push({
      rel: relative(options.out, proxy),
      path: proxy,
      content: renderProxyRoutes(existing, model, options.module),
      generated: true,
      proxy: true,
    });
  }
  for (const f of files) f.content = await prettify(f.path, f.content);
  return { model, files };
}

function listGenerated(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listGenerated(path);
    return readFileSync(path, 'utf8').includes(MARK) ? [path] : [];
  });
}

/** Diferencias entre el plan y el disco: `{ changed, missing, stale }` (rutas relativas al repo web). */
export function diff(options, files) {
  const rel = (p) => relative(options.out, p).replaceAll('\\', '/');
  const changed = [];
  const missing = [];
  for (const f of files) {
    if (!existsSync(f.path)) missing.push(rel(f.path));
    else if (f.generated && readFileSync(f.path, 'utf8') !== f.content) changed.push(rel(f.path));
  }
  const planned = new Set(files.map((f) => resolve(f.path)));
  const stale = listGenerated(join(options.out, 'src/generated'))
    .filter((p) => !planned.has(resolve(p)))
    .map(rel);
  return { changed, missing, stale };
}

function write(options, files) {
  const done = { written: [], kept: [], removed: [] };
  for (const f of files) {
    const exists = existsSync(f.path);
    if (exists && !f.generated) {
      done.kept.push(f.path);
      continue;
    }
    if (exists && !f.proxy && !options.force && !readFileSync(f.path, 'utf8').includes(MARK))
      throw new Error(
        `${f.path} existe y no tiene la cabecera ${MARK}: no se pisa (--force para reemplazarlo)`,
      );
    if (exists && readFileSync(f.path, 'utf8') === f.content) continue;
    mkdirSync(dirname(f.path), { recursive: true });
    writeFileSync(f.path, f.content);
    done.written.push(f.path);
  }
  for (const stale of diff(options, files).stale) {
    rmSync(join(options.out, stale));
    done.removed.push(stale);
  }
  return done;
}

export async function run(argv, { log = console.log, cwd = process.cwd() } = {}) {
  const options = resolveOptions(parseArgs(argv), { cwd });
  const { model, files } = await plan(options);
  const ids = model.resources.map((r) => r.id).join(', ');
  if (options.check) {
    const d = diff(options, files);
    const issues = [
      ...d.changed.map((p) => `desactualizado: ${p}`),
      ...d.missing.map((p) => `falta: ${p}`),
      ...d.stale.map((p) => `sobra: ${p}`),
    ];
    if (issues.length) {
      log(
        `knx:crud --check: lo generado no coincide con el OpenAPI (${ids})\n  ${issues.join('\n  ')}\nCorrer pnpm knx:crud sin --check y commitear.`,
      );
      return 1;
    }
    log(`knx:crud --check: al día (${ids}, ${files.length} archivos)`);
    return 0;
  }
  if (options.dryRun) {
    for (const f of files)
      log(`${f.generated ? 'generar' : 'override'} ${relative(options.out, f.path)}`);
    return 0;
  }
  const done = write(options, files);
  log(
    `knx:crud: ${model.resources.length} recursos (${ids}) → ${relative(cwd, join(options.out, 'src/generated')) || '.'}`,
  );
  log(
    `  ${done.written.length} archivos escritos, ${done.kept.length} overrides conservados, ${done.removed.length} obsoletos borrados`,
  );
  if (proxyTarget(options)) log(`  rutas del BFF proxy: ${proxyTarget(options)}`);
  log(
    "Integrar en el manifest: import { generatedRoutes, generatedNavigation, GENERATED_PERMISSIONS, initGenerated } from './generated'",
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`knx:crud: ${error.message}`);
      process.exit(2);
    },
  );
}
