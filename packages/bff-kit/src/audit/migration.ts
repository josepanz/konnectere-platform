// Generador de la migración SQL de la auditoría de datos (Prisma: `prisma/migrations/<ts>_<name>/migration.sql`).
import { SQL_HELPERS, SQL_TABLES } from './sql-base.js';
import { SQL_TRIGGER } from './sql-trigger.js';
import { SQL_VERIFY } from './sql-verify.js';

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

export interface AuditedTable {
  /** Nombre físico de la tabla (el de `@@map`). */
  name: string;
  /** Columnas de la clave del registro; por defecto, la clave primaria de la tabla. */
  pk?: readonly string[] | undefined;
  /** Columnas de alta frecuencia que no generan versión si cambian solas (sin actor explícito). */
  volatile?: readonly string[] | undefined;
}

export interface AuditMigrationOptions {
  tables: readonly AuditedTable[];
  /** Columnas extra a redactar (`{ table, column }`), además de la convención por nombre. */
  redactions?: ReadonlyArray<{ table: string; column: string }> | undefined;
  /** Incluye tablas de soporte, funciones y triggers de guard. `false`: solo agrega tablas. Default `true`. */
  includeBase?: boolean | undefined;
}

function ident(value: string, what: string): string {
  if (!IDENT.test(value)) throw new Error(`${what} inválido: ${JSON.stringify(value)}`);
  return value;
}

function lit(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function textArray(values: readonly string[] | undefined, what: string): string {
  if (!values || values.length === 0) return 'NULL';
  return `ARRAY[${values.map((v) => lit(ident(v, what))).join(', ')}]::TEXT[]`;
}

function tablesSql(tables: readonly AuditedTable[]): string {
  const rows = tables.map((t) => {
    const name = lit(ident(t.name, 'Nombre de tabla'));
    const volatile = t.volatile?.length ? textArray(t.volatile, 'Columna') : "'{}'::TEXT[]";
    return `  (${name}, ${textArray(t.pk, 'Columna')}, ${volatile})`;
  });
  return `-- ---------------------------------------------------------------- 7) tablas auditadas (opt-in)

INSERT INTO "data_audit_table" ("table_name", "pk_columns", "volatile_columns") VALUES
${rows.join(',\n')}
ON CONFLICT ("table_name") DO UPDATE SET
  "pk_columns" = coalesce(EXCLUDED."pk_columns", "data_audit_table"."pk_columns"),
  "volatile_columns" = EXCLUDED."volatile_columns";
`;
}

function redactionsSql(redactions: NonNullable<AuditMigrationOptions['redactions']>): string {
  const rows = redactions.map(
    (r) => `  (${lit(ident(r.table, 'Nombre de tabla'))}, ${lit(ident(r.column, 'Columna'))})`,
  );
  return `INSERT INTO "data_audit_redaction" ("table_name", "column_name") VALUES
${rows.join(',\n')}
ON CONFLICT DO NOTHING;
`;
}

/** SQL completo de la migración. Es determinista: la misma entrada produce el mismo texto. */
export function buildAuditMigrationSql(options: AuditMigrationOptions): string {
  if (options.tables.length === 0) throw new Error('Indicá al menos una tabla');
  const includeBase = options.includeBase ?? true;
  const header = `-- Auditoría de datos por trigger (generado por \`knx-audit migration\`).
-- Es compatible hacia atrás: agrega columnas con default o nulables, tablas, funciones y triggers.
-- La integridad es una cadena de SHA-256 verificable sin clave (fn_knx_data_audit_verify).
`;
  const parts = [header];
  if (includeBase) parts.push(SQL_TABLES, SQL_HELPERS, SQL_TRIGGER, SQL_VERIFY);
  if (options.redactions?.length) parts.push(redactionsSql(options.redactions));
  parts.push(tablesSql(options.tables), 'SELECT fn_knx_data_audit_sync();\n');
  return parts.join('\n');
}

/** Campos a copiar en cada `model` de `schema.prisma` de una tabla auditada (evita drift del schema). */
export const PRISMA_AUDIT_FIELDS = `  createdAt       DateTime  @default(now()) @map("created_at") @db.Timestamptz(3)
  createdBy       String?   @map("created_by")
  lastChangedAt   DateTime? @map("last_changed_at") @db.Timestamptz(3)
  lastChangedBy   String?   @map("last_changed_by")
  changedReason   String?   @map("changed_reason")
  audVersion      Int       @default(1) @map("aud_version")
  checksum        String?
  changeSignature String?   @map("change_signature")`;

/** Tablas ya auditadas en migraciones anteriores (para decidir si hace falta la base). */
export function hasAuditBase(existingMigrationSql: readonly string[]): boolean {
  return existingMigrationSql.some((sql) => sql.includes('fn_knx_data_audit_sync'));
}
