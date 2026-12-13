#!/usr/bin/env node
// `knx-audit`: generador de la migración SQL de la auditoría de datos.
//   knx-audit migration --tables contact,deal [--pk deal=tenant_id+id] [--volatile contact=visits]
//                       [--redact contact.notes] [--dir prisma/migrations] [--name data_audit]
//                       [--base | --no-base] [--stdout]
//   knx-audit fields      imprime los campos de Prisma para cada modelo auditado
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type AuditedTable,
  PRISMA_AUDIT_FIELDS,
  buildAuditMigrationSql,
  hasAuditBase,
} from './audit/migration.js';

export interface CliArgs {
  command: string;
  flags: Map<string, string | true>;
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const [command = 'help', ...rest] = argv;
  const flags = new Map<string, string | true>();
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i] as string;
    if (!arg.startsWith('--')) throw new Error(`Argumento inesperado: ${arg}`);
    const next = rest[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags.set(arg.slice(2), next);
      i += 1;
    } else flags.set(arg.slice(2), true);
  }
  return { command, flags };
}

function csv(value: string | true | undefined): string[] {
  return typeof value === 'string'
    ? value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    : [];
}

/** `tabla=col1+col2,otra=col` -> mapa tabla -> columnas. */
function columnMap(value: string | true | undefined): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csv(value)) {
    const [table, cols] = part.split('=');
    if (!table || !cols) throw new Error(`Formato inválido (usar tabla=col1+col2): ${part}`);
    map.set(table, cols.split('+'));
  }
  return map;
}

export function tablesFromFlags(flags: CliArgs['flags']): AuditedTable[] {
  const names = csv(flags.get('tables'));
  if (names.length === 0) throw new Error('--tables es obligatorio (tablas separadas por coma)');
  const pk = columnMap(flags.get('pk'));
  const volatile = columnMap(flags.get('volatile'));
  return names.map((name) => ({ name, pk: pk.get(name), volatile: volatile.get(name) }));
}

export function redactionsFromFlags(
  flags: CliArgs['flags'],
): Array<{ table: string; column: string }> {
  return csv(flags.get('redact')).map((entry) => {
    const [table, column] = entry.split('.');
    if (!table || !column) throw new Error(`--redact usa tabla.columna: ${entry}`);
    return { table, column };
  });
}

function timestamp(now: Date): string {
  return now.toISOString().replace(/\D/g, '').slice(0, 14);
}

function existingSql(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((entry) => join(dir, entry, 'migration.sql'))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'));
}

export function runCli(argv: readonly string[], now: Date = new Date()): string {
  const { command, flags } = parseCliArgs(argv);
  if (command === 'fields') return `${PRISMA_AUDIT_FIELDS}\n`;
  if (command !== 'migration') {
    return 'Uso: knx-audit migration --tables a,b [--pk t=c1+c2] [--volatile t=c] [--redact t.c] [--dir prisma/migrations] [--name data_audit] [--base|--no-base] [--stdout]\n     knx-audit fields\n';
  }
  const dir =
    typeof flags.get('dir') === 'string' ? (flags.get('dir') as string) : 'prisma/migrations';
  const base = flags.has('base')
    ? true
    : flags.has('no-base')
      ? false
      : !hasAuditBase(existingSql(dir));
  const sql = buildAuditMigrationSql({
    tables: tablesFromFlags(flags),
    redactions: redactionsFromFlags(flags),
    includeBase: base,
  });
  if (flags.has('stdout')) return sql;
  const name =
    typeof flags.get('name') === 'string'
      ? (flags.get('name') as string)
      : base
        ? 'data_audit'
        : 'data_audit_tables';
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error('--name solo admite a-z, 0-9 y _');
  const target = join(dir, `${timestamp(now)}_${name}`);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'migration.sql'), sql);
  return `Migración escrita en ${join(target, 'migration.sql')} (${base ? 'completa' : 'solo tablas'}).\nAgregá a cada modelo auditado de schema.prisma los campos de \`knx-audit fields\`.\n`;
}

/**
 * ¿Este módulo es el punto de entrada? Compara URLs de archivo reales: en Windows `argv[1]` es
 * `C:\ruta\cli.js` (no una URL válida si se le antepone `file://`) y en Linux/macOS el bin suele ser un
 * symlink, por eso se resuelve con `realpathSync` antes de convertir con `pathToFileURL`.
 */
export function isMainModule(metaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  try {
    return metaUrl === pathToFileURL(realpathSync(argv1)).href;
  } catch {
    return metaUrl === pathToFileURL(argv1).href;
  }
}

if (isMainModule(import.meta.url, process.argv[1])) {
  try {
    process.stdout.write(runCli(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
