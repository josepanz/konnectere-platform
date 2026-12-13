// Contrato de auditoría: eventos (qué pasó), cambios de datos (antes/después) y verificación de
// integridad. Compartido por bff-kit, los BFF, admin-bff y admin-web.

/** Origen de un registro: `konnectere` (admin-bff), `guardian` o el id de un servicio (`crm-bff`). */
export type AuditSource = 'konnectere' | 'guardian' | (string & {});

/** Estado de una fuente de auditoría (`GET /audit/sources`). `disabled`: no configurada; `down`: configurada pero no responde. */
export const AUDIT_SOURCE_STATUSES = ['up', 'down', 'disabled'] as const;
export type AuditSourceStatus = (typeof AUDIT_SOURCE_STATUSES)[number];

export interface AuditSourceInfo {
  id: AuditSource;
  status: AuditSourceStatus;
  /** Qué ofrece la fuente (las pantallas ocultan lo que no ofrece). */
  capabilities: { events: boolean; dataChanges: boolean; verify: boolean };
}

/** Código de evento estable: mayúsculas, dígitos y `_`, hasta 64 caracteres. */
export type AuditCode = string & {};
export const AUDIT_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

export const AUDIT_OUTCOMES = ['success', 'failure', 'denied'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const AUDIT_LOCALES = ['es', 'en'] as const;
export type AuditLocale = (typeof AUDIT_LOCALES)[number];
export const DEFAULT_AUDIT_LOCALE: AuditLocale = 'es';

export type AuditDetailValue = string | number | boolean | null;
export type AuditDetail = Readonly<Record<string, AuditDetailValue>>;

/** Evento de auditoría tal como lo emite un BFF (sin hash: lo asigna admin-bff al ingerir). */
export interface AuditEventInput {
  /** Identificador único del evento en su origen (UUID); base de la idempotencia `source + eventId`. */
  eventId: string;
  code: AuditCode;
  outcome: AuditOutcome;
  /** `user:<id>`, `service:<id>` o `system:<nombre>`. */
  actor: string;
  /** Recurso afectado, p. ej. `GET /api/crm/v1/contacts` o `user:42`. */
  resource?: string | undefined;
  module?: string | undefined;
  traceId?: string | undefined;
  /** IP ya enmascarada. */
  ip?: string | undefined;
  /** User-agent resumido. */
  userAgent?: string | undefined;
  detail?: AuditDetail | undefined;
  occurredAt: string;
}

/** Evento persistido y legible. `name` y `description` los genera el servidor a partir del código. */
export interface AuditEvent extends Omit<AuditEventInput, 'eventId'> {
  id: string;
  source: AuditSource;
  seq: number;
  name: string;
  description: string;
  prevHash: string;
  hash: string;
  canonVersion: number;
}

export type DataOperation = 'I' | 'U' | 'D';

/** Una fila del `data_audit_log` de un BFF (copiada tal cual a admin-bff por el relay). */
export interface DataChange {
  source: AuditSource;
  seq: number;
  table: string;
  recordId: string;
  operation: DataOperation;
  audVersion: number | null;
  /** Columnas que cambiaron (incluye las redactadas, cuyo valor no se guarda). */
  changedColumns: string[];
  /** Solo columnas cambiadas más la clave (UPDATE); fila completa en INSERT/DELETE. Redactado. */
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  checksum: string | null;
  prevSignature: string | null;
  changeSignature: string | null;
  actor: string;
  reason: string | null;
  traceId: string | null;
  ip: string | null;
  userAgent: string | null;
  /** Origen del cambio dentro del servicio (`http`, `m2m`, `job`...), de `knx.source`. */
  origin?: string | null | undefined;
  at: string;
  prevRowHash?: string | undefined;
  rowHash?: string | undefined;
}

/** Diferencia de un campo entre dos versiones. `redacted`: cambió pero su valor no se guarda. */
export interface FieldDiff {
  field: string;
  before: unknown;
  after: unknown;
  change: 'added' | 'removed' | 'modified';
  redacted: boolean;
}

export interface RecordVersion {
  change: DataChange;
  diff: FieldDiff[];
}

export interface RecordHistory {
  source: AuditSource;
  table: string;
  recordId: string;
  versions: RecordVersion[];
}

export const VERIFY_FAILURES = [
  'ROW_HASH_MISMATCH',
  'PREV_HASH_MISMATCH',
  'SIGNATURE_MISMATCH',
  'SIGNATURE_CHAIN_BROKEN',
  'VERSION_GAP',
  'LIVE_ROW_MISMATCH',
  'LIVE_ROW_UNLOGGED',
  'ANCHOR_MISMATCH',
] as const;
export type VerifyFailure = (typeof VERIFY_FAILURES)[number];

export interface VerifyResult {
  source: AuditSource;
  scope: 'global' | 'record';
  ok: boolean;
  /** Filas del log revisadas. */
  checked: number;
  /** Primer `seq` roto (si lo hay). */
  brokenAtSeq?: number | undefined;
  failure?: VerifyFailure | undefined;
  table?: string | undefined;
  recordId?: string | undefined;
  /** Id del ancla global que no coincide (`failure: 'ANCHOR_MISMATCH'`). */
  anchorId?: number | undefined;
  verifiedAt: string;
  /** La fuente no pudo consultarse (guardian caído, etc.). */
  unavailable?: boolean | undefined;
}

export interface DataChangePage {
  items: DataChange[];
  /** Pasar como `before` para la página siguiente (más antigua); ausente si no hay más. */
  nextBefore?: number | undefined;
}

/** Diferencias campo a campo entre `oldData` y `newData`. */
export function diffFields(
  change: Pick<DataChange, 'oldData' | 'newData' | 'changedColumns'>,
): FieldDiff[] {
  const before = change.oldData ?? {};
  const after = change.newData ?? {};
  const keys = new Set<string>(change.changedColumns);
  return [...keys].sort().map((field) => {
    const hasBefore = field in before;
    const hasAfter = field in after;
    const redacted = !hasBefore && !hasAfter;
    const b = before[field];
    const a = after[field];
    let kind: FieldDiff['change'] = 'modified';
    if (change.oldData === null || (!hasBefore && hasAfter)) kind = 'added';
    else if (change.newData === null || (hasBefore && !hasAfter)) kind = 'removed';
    return { field, before: b, after: a, change: kind, redacted };
  });
}
