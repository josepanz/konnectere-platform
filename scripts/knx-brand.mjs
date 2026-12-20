#!/usr/bin/env node
// `pnpm knx:brand import <tokens.json>` — convierte los tokens de marca de un sistema (W3C Design Tokens, Style Dictionary o
// Tokens Studio; detección automática o --format) en un `brand.json` válido para `brandFromConfig` de la UI.
//   pnpm knx:brand import tokens.json --id acme --name "Acme" --out brand.json [--format w3c|style-dictionary|tokens-studio]
//     [--map mapping.json] [--title ...] [--logo-url ...] [--favicon-url ...] [--font-css-url ...] [--report report.json]
//     [--fill-foreground] [--strict]
// Imprime el reporte (tokens mapeados, no mapeados con sugerencia, advertencias de contraste AA). `--map` fuerza destinos:
// `{ "color.brand.500": "primary", "color.x": "dark.primary" }`. `--strict` convierte las advertencias en error.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBrand, detectFormat, readTokens, validateBrand } from './lib/brand-import.mjs';

const VALUE_FLAGS = {
  '--out': 'out',
  '--format': 'format',
  '--map': 'map',
  '--id': 'id',
  '--name': 'name',
  '--title': 'title',
  '--logo-url': 'logoUrl',
  '--logo-dark-url': 'logoDarkUrl',
  '--favicon-url': 'faviconUrl',
  '--font-css-url': 'fontCssUrl',
  '--report': 'report',
};

export function parseArgs(argv) {
  const [command, file, ...rest] = argv;
  const args = { command, file };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (VALUE_FLAGS[flag]) {
      const value = rest[(i += 1)];
      if (value === undefined || value.startsWith('--'))
        throw new Error(`${flag} requiere un valor`);
      args[VALUE_FLAGS[flag]] = value;
    } else if (flag === '--fill-foreground') args.fillForeground = true;
    else if (flag === '--strict') args.strict = true;
    else throw new Error(`argumento desconocido: ${flag}`);
  }
  return args;
}

/** Importa un documento de tokens ya leído. Devuelve `{ brand, report, format }`; lanza si la marca no es válida. */
export function importBrand(doc, args = {}) {
  const format = args.format ?? detectFormat(doc);
  const map = args.map ? (typeof args.map === 'string' ? JSON.parse(args.map) : args.map) : {};
  const { brand, report } = buildBrand(readTokens(doc, format), {
    map,
    fillForeground: Boolean(args.fillForeground),
    meta: {
      id: args.id,
      name: args.name,
      title: args.title,
      logoUrl: args.logoUrl,
      logoDarkUrl: args.logoDarkUrl,
      faviconUrl: args.faviconUrl,
      fontCssUrl: args.fontCssUrl,
    },
  });
  const issues = validateBrand(brand);
  if (issues.length > 0)
    throw new Error(`la marca generada no es válida:\n  - ${issues.join('\n  - ')}`);
  if (args.strict && report.warnings.length > 0)
    throw new Error(
      `--strict: ${report.warnings.length} advertencia(s):\n  - ${report.warnings.join('\n  - ')}`,
    );
  return { brand, report, format };
}

function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.command !== 'import' || !args.file)
      throw new Error(
        'uso: knx:brand import <tokens.json> --id <id> [--name ...] [--out brand.json] [--format ...] [--map mapping.json] [--report report.json]',
      );
    const map = args.map ? JSON.parse(readFileSync(resolve(args.map), 'utf8')) : undefined;
    const { brand, report, format } = importBrand(
      JSON.parse(readFileSync(resolve(args.file), 'utf8')),
      { ...args, map },
    );
    const out = resolve(args.out ?? 'brand.json');
    writeFileSync(out, `${JSON.stringify(brand, null, 2)}\n`);
    if (args.report) writeFileSync(resolve(args.report), `${JSON.stringify(report, null, 2)}\n`);
    console.log(
      `formato ${format}: ${report.mapped.length} token(s) mapeados, ${report.unmapped.length} sin mapear -> ${out}`,
    );
    for (const u of report.unmapped)
      console.log(
        `  sin mapear: ${u.path} (${u.reason})${u.suggestion ? ` — sugerencia: --map con ${JSON.stringify(u.suggestion.map)}` : ''}`,
      );
    for (const s of report.suggestions)
      console.log(
        `  sugerencia: ${s.mode}.${s.token} = ${s.value} (${s.reason}); aplicar con --fill-foreground`,
      );
    for (const w of report.warnings) console.warn(`  AVISO: ${w}`);
  } catch (error) {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
