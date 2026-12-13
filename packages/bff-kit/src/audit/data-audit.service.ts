import { Inject, Injectable } from '@nestjs/common';
import {
  type DataChange,
  type DataChangePage,
  type DataOperation,
  type RecordHistory,
  type VerifyFailure,
  type VerifyResult,
  diffFields,
} from '@josepanz/konnectere-contracts';
import {
  type AuditContext,
  applyAuditContext,
  currentAuditContext,
  runInAuditTransaction,
} from './context.js';
import { type DataAuditConfig } from './config.js';
import {
  DATA_AUDIT_CLIENT,
  DATA_AUDIT_CONFIG,
  type RawQueryClient,
  type TransactionalClient,
} from './types.js';

export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
export const MAX_LIMIT = 500;
export const DEFAULT_LIMIT = 50;
const HISTORY_MAX = 1000;

export interface DataChangeFilters {
  table?: string | undefined;
  recordId?: string | undefined;
  actor?: string | undefined;
  traceId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  /** Solo filas con `seq` menor (paginación hacia atrás). */
  before?: number | undefined;
  limit?: number | undefined;
}

export interface RelayCursor {
  txId: number;
  seq: number;
}

export interface RelayBatch {
  changes: DataChange[];
  /** Cursor tras el lote (el mismo `cursor` recibido si no hay filas). */
  last: RelayCursor;
}

interface LogRow {
  seq: bigint | number | string;
  table_name: string;
  record_id: string;
  operation: DataOperation;
  aud_version: number | null;
  changed_columns: string[];
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  checksum: string | null;
  prev_signature: string | null;
  change_signature: string | null;
  actor: string;
  reason: string | null;
  trace_id: string | null;
  ip: string | null;
  user_agent: string | null;
  source: string | null;
  tx_id: bigint | number | string;
  at: Date | string;
  prev_row_hash: string;
  row_hash: string;
}

const COLUMNS = `seq, table_name, record_id, operation, aud_version, changed_columns, old_data, new_data,
  checksum, prev_signature, change_signature, actor, reason, trace_id, ip, user_agent, source, tx_id,
  "at", prev_row_hash, row_hash`;

function toSeq(value: bigint | number | string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new RangeError(`seq fuera de rango: ${String(value)}`);
  return n;
}

export function rowToChange(row: LogRow, source: string): DataChange {
  return {
    source,
    seq: toSeq(row.seq),
    table: row.table_name,
    recordId: row.record_id,
    operation: row.operation,
    audVersion: row.aud_version,
    changedColumns: row.changed_columns,
    oldData: row.old_data,
    newData: row.new_data,
    checksum: row.checksum,
    prevSignature: row.prev_signature,
    changeSignature: row.change_signature,
    actor: row.actor,
    reason: row.reason,
    traceId: row.trace_id,
    ip: row.ip,
    userAgent: row.user_agent,
    origin: row.source,
    at: new Date(row.at).toISOString(),
    prevRowHash: row.prev_row_hash,
    rowHash: row.row_hash,
  };
}

export function assertIdentifier(value: string, what: string): string {
  if (!IDENTIFIER.test(value)) throw new RangeError(`${what} inválido`);
  return value;
}

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT);
}

interface RawVerify {
  ok: boolean;
  checked: number | string;
  brokenAtSeq?: number | string | null;
  anchorId?: number | string | null;
  failure?: VerifyFailure | null;
  table?: string | null;
  recordId?: string | null;
}

function optionalNumber(value: number | string | null | undefined): { n?: number } {
  return value === null || value === undefined ? {} : { n: Number(value) };
}

/** Normaliza el jsonb de `fn_knx_data_audit_verify` (objeto o texto según el driver). */
export function toVerifyResult(
  raw: unknown,
  source: string,
  scope: VerifyResult['scope'],
): VerifyResult {
  const result = (typeof raw === 'string' ? JSON.parse(raw) : raw) as RawVerify;
  const broken = optionalNumber(result.brokenAtSeq).n;
  const anchor = optionalNumber(result.anchorId).n;
  return {
    source,
    scope,
    ok: result.ok,
    checked: Number(result.checked),
    ...(broken !== undefined ? { brokenAtSeq: broken } : {}),
    ...(result.failure ? { failure: result.failure } : {}),
    ...(result.table ? { table: result.table } : {}),
    ...(result.recordId ? { recordId: result.recordId } : {}),
    ...(anchor !== undefined ? { anchorId: anchor } : {}),
    verifiedAt: new Date().toISOString(),
  };
}

/** Consultas, verificación y transacciones auditadas sobre `data_audit_log`. */
@Injectable()
export class DataAuditService {
  constructor(
    @Inject(DATA_AUDIT_CLIENT) private readonly client: TransactionalClient,
    @Inject(DATA_AUDIT_CONFIG) private readonly config: DataAuditConfig,
  ) {}

  get source(): string {
    return this.config.source;
  }

  /**
   * Ejecuta `fn` en una transacción con el contexto de auditoría de la request (o `override`).
   * Con la auditoría desactivada abre la transacción sin fijar contexto.
   */
  run<T>(fn: (tx: RawQueryClient) => Promise<T>, override?: Partial<AuditContext>): Promise<T> {
    const ctx: AuditContext = { actor: '', ...currentAuditContext(), ...override };
    return this.client.$transaction(async (tx) => {
      if (this.config.enabled) await applyAuditContext(tx, ctx);
      return runInAuditTransaction(tx, () => fn(tx));
    });
  }

  async list(filters: DataChangeFilters = {}): Promise<DataChangePage> {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown): void => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (filters.table) add('table_name = ?', assertIdentifier(filters.table, 'table'));
    if (filters.recordId) add('record_id = ?', filters.recordId);
    if (filters.actor) add('actor = ?', filters.actor);
    if (filters.traceId) add('trace_id = ?', filters.traceId);
    if (filters.from) add('"at" >= ?', filters.from);
    if (filters.to) add('"at" <= ?', filters.to);
    if (filters.before !== undefined) add('seq < ?::bigint', filters.before);
    const limit = clampLimit(filters.limit);
    params.push(limit + 1);
    const sql = `SELECT ${COLUMNS} FROM data_audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY seq DESC LIMIT $${params.length}`;
    const rows = await this.client.$queryRawUnsafe<LogRow[]>(sql, ...params);
    const page = rows.slice(0, limit).map((row) => rowToChange(row, this.source));
    const last = page[page.length - 1];
    return rows.length > limit && last ? { items: page, nextBefore: last.seq } : { items: page };
  }

  /**
   * Cambios posteriores a `cursor` en orden `(tx_id, seq)`, solo de transacciones ya cerradas
   * (`tx_id < xmin` del snapshot): `seq` no sigue el orden de commit, así que avanzar por `seq`
   * podría saltear filas de transacciones lentas. Lo usa el relay.
   */
  async changesAfter(cursor: RelayCursor, limit: number, tx?: RawQueryClient): Promise<RelayBatch> {
    const rows = await (tx ?? this.client).$queryRawUnsafe<LogRow[]>(
      `SELECT ${COLUMNS} FROM data_audit_log
        WHERE (tx_id, seq) > ($1::bigint, $2::bigint)
          AND tx_id < pg_snapshot_xmin(pg_current_snapshot())::text::bigint
        ORDER BY tx_id, seq LIMIT $3`,
      cursor.txId,
      cursor.seq,
      clampLimit(limit),
    );
    const last = rows[rows.length - 1];
    return {
      changes: rows.map((row) => rowToChange(row, this.source)),
      last: last ? { txId: toSeq(last.tx_id), seq: toSeq(last.seq) } : cursor,
    };
  }

  /** Historial completo de un registro con el diff campo a campo de cada versión. */
  async history(table: string, recordId: string): Promise<RecordHistory> {
    const rows = await this.client.$queryRawUnsafe<LogRow[]>(
      `SELECT ${COLUMNS} FROM data_audit_log WHERE table_name = $1 AND record_id = $2
       ORDER BY seq ASC LIMIT ${HISTORY_MAX}`,
      assertIdentifier(table, 'table'),
      recordId,
    );
    const versions = rows.map((row) => {
      const change = rowToChange(row, this.source);
      return { change, diff: diffFields(change) };
    });
    return { source: this.source, table, recordId, versions };
  }

  /** Crea un ancla global con las transacciones cerradas desde la anterior (job periódico). */
  async anchor(): Promise<{ id: number; rows: number; digest: string } | null> {
    const rows = await this.client.$queryRawUnsafe<Array<{ result: unknown }>>(
      'SELECT fn_knx_data_audit_anchor() AS result',
    );
    const raw = rows[0]?.result;
    if (raw === null || raw === undefined) return null;
    const value = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
      id: number | string;
      rows: number | string;
      digest: string;
    };
    return { id: Number(value.id), rows: Number(value.rows), digest: value.digest };
  }

  /**
   * Verifica la integridad. Sin `table`/`recordId`: cadena global, cadenas por registro y filas
   * vivas. Con ambos: solo ese registro.
   */
  async verify(
    scope: {
      table?: string | undefined;
      recordId?: string | undefined;
      fromSeq?: number | undefined;
    } = {},
  ): Promise<VerifyResult> {
    const record = scope.table !== undefined && scope.recordId !== undefined;
    if ((scope.table === undefined) !== (scope.recordId === undefined)) {
      throw new RangeError('table y recordId van juntos');
    }
    const table = record ? assertIdentifier(scope.table as string, 'table') : null;
    const rows = await this.client.$queryRawUnsafe<Array<{ result: unknown }>>(
      'SELECT fn_knx_data_audit_verify($1::text, $2::text, $3::bigint) AS result',
      table,
      record ? (scope.recordId as string) : null,
      Math.max(0, Math.trunc(scope.fromSeq ?? 0)),
    );
    return toVerifyResult(rows[0]?.result, this.source, record ? 'record' : 'global');
  }
}
