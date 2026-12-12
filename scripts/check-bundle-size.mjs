#!/usr/bin/env node
// Presupuesto de tamaño de bundle (gzip y brotli, en KB) por entrada, leído de `bundle-budget.json`.
// Uso: node scripts/check-bundle-size.mjs [--budget bundle-budget.json] [--root .] [--json]
//        [--out bundle-size.json] [--base base/bundle-size.json] [--markdown-out bundle-report.md]
//   --json          imprime el resultado como JSON en stdout (la salida legible va a stderr)
//   --out           guarda el resultado JSON en un archivo (lo usa el paso de CI para comparar contra la rama base)
//   --base          resultado JSON de la rama base: agrega la diferencia a la tabla markdown
//   --markdown-out  guarda la tabla markdown (comentario de PR / job summary)
// Termina con código 1 si alguna entrada excede su presupuesto, 2 si el uso o el presupuesto son inválidos.
// Formato de bundle-budget.json: ver templates/repo/bundle-budget.json.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

export const MARKER = '<!-- konnectere-bundle-size -->';

/** Traduce un `*` (o `**`) que empieza en `i`: devuelve el patrón y el índice del último carácter consumido. */
function starToRegExp(glob, i) {
  if (glob[i + 1] !== '*') return { out: '[^/]*', next: i };
  if (glob[i + 2] === '/') return { out: '(?:.*/)?', next: i + 2 };
  return { out: '.*', next: i + 1 };
}

/** Traduce un carácter que no abre ni cierra llaves ni es `*`. */
function charToRegExp(c, insideBraces) {
  if (c === '?') return '[^/]';
  if (c === ',' && insideBraces) return '|';
  return c.replace(/[.+^$()|[\]\\]/g, '\\$&');
}

/** Convierte un glob (`**`, `*`, `?`, `{a,b}`) a RegExp sobre rutas con `/`. */
export function globToRegExp(glob) {
  let out = '';
  let braces = 0;
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    i += 1;
    if (c === '*') {
      const star = starToRegExp(glob, i - 1);
      out += star.out;
      i = star.next + 1;
    } else if (c === '{') {
      braces += 1;
      out += '(?:';
    } else if (c === '}' && braces > 0) {
      braces -= 1;
      out += ')';
    } else out += charToRegExp(c, braces > 0);
  }
  return new RegExp(`^${out}$`);
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === 'node_modules') continue;
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

const kb = (bytes) => bytes / 1024;
const round = (n) => Math.round(n * 100) / 100;

/** Mide una entrada: suma gzip y brotli de los archivos que cumplen `include` y no cumplen `exclude`. */
export function measureEntry(entry, files, readFile = (path) => readFileSync(path)) {
  const include = (entry.include ?? []).map(globToRegExp);
  const exclude = (entry.exclude ?? []).map(globToRegExp);
  const matched = files.filter(
    ({ rel }) => include.some((re) => re.test(rel)) && !exclude.some((re) => re.test(rel)),
  );
  let gzip = 0;
  let brotli = 0;
  for (const { path } of matched) {
    const content = readFile(path);
    gzip += gzipSync(content, { level: 9 }).length;
    brotli += brotliCompressSync(content, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length;
  }
  const result = {
    name: entry.name,
    files: matched.map(({ rel }) => rel).sort(),
    gzipKb: round(kb(gzip)),
    brotliKb: round(kb(brotli)),
    limits: { gzipKb: entry.gzipKb ?? null, brotliKb: entry.brotliKb ?? null },
  };
  const gzipOk = result.limits.gzipKb === null || result.gzipKb <= result.limits.gzipKb;
  const brotliOk = result.limits.brotliKb === null || result.brotliKb <= result.limits.brotliKb;
  const empty = matched.length === 0 && entry.optional !== true;
  return { ...result, ok: gzipOk && brotliOk && !empty, empty: empty };
}

export function validateBudget(budget) {
  if (!budget || typeof budget !== 'object' || !Array.isArray(budget.entries)) {
    throw new Error('bundle-budget.json debe tener un arreglo "entries"');
  }
  for (const entry of budget.entries) {
    if (
      typeof entry.name !== 'string' ||
      !Array.isArray(entry.include) ||
      entry.include.length === 0
    ) {
      throw new Error('cada entrada necesita "name" (string) e "include" (arreglo de globs)');
    }
  }
}

export function measure(budget, root) {
  validateBudget(budget);
  const distDir = resolve(root, budget.dist ?? 'dist');
  const files = [...walk(distDir)].map((path) => ({
    path,
    rel: relative(distDir, path).split(sep).join('/'),
  }));
  const entries = budget.entries.map((entry) => measureEntry(entry, files));
  return { dist: budget.dist ?? 'dist', entries, ok: entries.every((entry) => entry.ok) };
}

const fmt = (n) => n.toFixed(2);
const fmtDelta = (current, base) => {
  if (base === undefined) return 'n/d';
  const delta = round(current - base);
  return `${delta > 0 ? '+' : ''}${fmt(delta)}`;
};

function statusLabel(entry) {
  if (entry.empty) return 'sin archivos';
  return entry.ok ? 'OK' : 'EXCEDE';
}

/** Tabla markdown del resultado; con `base` agrega la diferencia contra la rama base. */
export function renderMarkdown(result, base) {
  const baseByName = new Map((base?.entries ?? []).map((entry) => [entry.name, entry]));
  const lines = [
    MARKER,
    '### Tamaño de bundle',
    '',
    '| Entrada | gzip (KB) | Δ base | brotli (KB) | Δ base | Presupuesto gzip / brotli | Estado |',
    '| --- | ---: | ---: | ---: | ---: | --- | :---: |',
  ];
  for (const entry of result.entries) {
    const before = baseByName.get(entry.name);
    const budget = `${entry.limits.gzipKb ?? '-'} / ${entry.limits.brotliKb ?? '-'}`;
    const status = statusLabel(entry);
    lines.push(
      `| ${entry.name} | ${fmt(entry.gzipKb)} | ${fmtDelta(entry.gzipKb, before?.gzipKb)} | ${fmt(entry.brotliKb)} | ${fmtDelta(entry.brotliKb, before?.brotliKb)} | ${budget} | ${status} |`,
    );
  }
  lines.push(
    '',
    base
      ? 'Δ contra la última corrida verde de la rama base.'
      : 'Sin referencia de la rama base: no hay diferencia.',
  );
  return `${lines.join('\n')}\n`;
}

export function renderText(result) {
  return result.entries
    .map(
      (e) =>
        `${e.ok ? 'OK  ' : 'FAIL'} ${e.name}: ${fmt(e.gzipKb)} KB gzip, ${fmt(e.brotliKb)} KB brotli ` +
        `(presupuesto ${e.limits.gzipKb ?? 'n/a'} / ${e.limits.brotliKb ?? 'n/a'} KB)` +
        (e.empty ? ' - ningún archivo coincide con "include"' : ''),
    )
    .join('\n');
}

function parseArgs(argv) {
  const args = { budget: 'bundle-budget.json', root: '.', json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--budget') args.budget = argv[++i];
    else if (arg === '--root') args.root = argv[++i];
    else if (arg === '--json') args.json = true;
    else if (arg === '--out') args.out = argv[++i];
    else if (arg === '--base') args.base = argv[++i];
    else if (arg === '--markdown-out') args.markdownOut = argv[++i];
    else throw new Error(`argumento desconocido: ${arg}`);
  }
  return args;
}

function main() {
  let args;
  let result;
  try {
    args = parseArgs(process.argv.slice(2));
    const root = resolve(args.root);
    const budget = JSON.parse(readFileSync(resolve(root, args.budget), 'utf8'));
    result = measure(budget, root);
  } catch (error) {
    console.error(`check-bundle-size: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  let base;
  if (args.base) {
    try {
      base = JSON.parse(readFileSync(resolve(args.base), 'utf8'));
    } catch {
      console.error(
        `check-bundle-size: sin referencia base legible en ${args.base} (se omite la diferencia)`,
      );
    }
  }
  if (args.out) writeFileSync(args.out, `${JSON.stringify(result, null, 2)}\n`);
  if (args.markdownOut) writeFileSync(args.markdownOut, renderMarkdown(result, base));
  if (args.json) {
    console.error(renderText(result));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else console.log(renderText(result));
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
