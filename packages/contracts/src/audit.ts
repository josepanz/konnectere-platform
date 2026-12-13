// Contrato de auditoría: eventos (qué pasó), cambios de datos (antes/después) y verificación de
// integridad. Compartido por bff-kit, los BFF, admin-bff y admin-web.

/** Origen de un registro: `konnectere` (admin-bff), `guardian` o el id de un servicio (`crm-bff`). */
export type AuditSource = 'konnectere' | 'guardian' | (string & {});

/** Estado de una fuente de auditoría (`GET /audit/sources`). `disabled`: no configurada; `down`: configurada pero no responde. */
export const AUDIT_SOURCE_STATUSES = ['up', 'down', 'disabled'] as const;
export type AuditSourceStatus = (typeof AUDIT_SOURCE_STATUSES)[number];

/** Qué ofrece una fuente: eventos, cambios de datos y/o verificación de integridad. */
export const AUDIT_SOURCE_CAPABILITIES = ['events', 'data', 'verify'] as const;
export type AuditSourceCapability = (typeof AUDIT_SOURCE_CAPABILITIES)[number];

/** Fuente de auditoría (`GET /audit/sources`). `capabilities` es un array exacto: solo lo que la fuente tiene. */
export interface AuditSourceInfo {
  id: AuditSource;
  kind: 'internal' | 'external';
  status: AuditSourceStatus;
  lastSeenAt?: string | undefined;
  /** Las pantallas ocultan lo que la fuente no declara; los BFF que solo relayan datos declaran `['data','verify']`. */
  capabilities: AuditSourceCapability[];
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

export const FIELD_DIFF_KINDS = ['added', 'removed', 'changed', 'redacted'] as const;
export type FieldDiffKind = (typeof FIELD_DIFF_KINDS)[number];

/**
 * Diferencia de un campo entre dos versiones. `redacted`: cambió pero su valor no se guarda, y NUNCA lleva
 * `before`/`after` (propiedades ausentes). `added` no lleva `before`; `removed` no lleva `after`.
 * Un `null` presente es un valor real.
 */
export interface FieldDiff {
  field: string;
  kind: FieldDiffKind;
  before?: unknown;
  after?: unknown;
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

/**
 * Diferencias campo a campo (§9.1). Sin `operation`, se infiere: `oldData` nulo = insert, `newData` nulo = delete.
 * Una columna sin valor en ninguno de los dos lados (redactada) es `redacted`, sin `before`/`after`.
 */
export function diffFields(
  change: Pick<DataChange, 'oldData' | 'newData' | 'changedColumns'> & {
    operation?: DataOperation | undefined;
  },
): FieldDiff[] {
  const before = change.oldData ?? {};
  const after = change.newData ?? {};
  const op =
    change.operation ?? (change.oldData === null ? 'I' : change.newData === null ? 'D' : 'U');
  const keys = new Set<string>(change.changedColumns);
  if (op === 'I') for (const k of Object.keys(after)) keys.add(k);
  if (op === 'D') for (const k of Object.keys(before)) keys.add(k);
  return [...keys].sort().map((field): FieldDiff => {
    const inOld = Object.hasOwn(before, field);
    const inNew = Object.hasOwn(after, field);
    if (!inOld && !inNew) return { field, kind: 'redacted' };
    if (op === 'I') return { field, kind: 'added', after: after[field] };
    if (op === 'D') return { field, kind: 'removed', before: before[field] };
    if (inOld && inNew)
      return { field, kind: 'changed', before: before[field], after: after[field] };
    if (inNew) return { field, kind: 'added', after: after[field] };
    return { field, kind: 'removed', before: before[field] };
  });
}

// ---- Contrato HTTP de admin-bff para la UI (`/api/admin/v1/audit/*`, spec §9 y §9.1) ----

export const DATA_OPERATION_NAMES = ['insert', 'update', 'delete'] as const;
/** Operación tal como la expone la API pública (`DataOperation` es la del log interno: I/U/D). */
export type DataOperationName = (typeof DATA_OPERATION_NAMES)[number];

/** Evento listo para la UI (textos resueltos según `lang`). */
export interface AuditEventItem {
  id: string;
  source: AuditSource;
  seq: number;
  at: string;
  code: AuditCode;
  name: string;
  description: string;
  outcome: AuditOutcome;
  actor: { id: string; provider?: string | undefined; display?: string | undefined };
  module: string;
  resource: { type: string; id?: string | undefined };
  traceId?: string | undefined;
  ip?: string | undefined;
  userAgent?: string | undefined;
  detail?: Record<string, unknown> | undefined;
  hash?: string | undefined;
  dataChangesCount: number;
}

/** Cambio de datos listo para la UI. `version` es la versión resultante (insert = 1). */
export interface DataChangeItem {
  id: string;
  source: AuditSource;
  module: string;
  table: string;
  recordId: string;
  operation: DataOperationName;
  version: number;
  at: string;
  actor: string;
  reason?: string | undefined;
  traceId?: string | undefined;
  changedColumns: string[];
  fields: FieldDiff[];
  checksum?: string | undefined;
}

/** `GET /audit/events/:source/:id`: el evento y los cambios de su traza (tope 200). */
export interface AuditEventDetail extends AuditEventItem {
  dataChanges?: DataChangeItem[] | undefined;
  dataChangesTruncated?: boolean | undefined;
}

/** `GET /audit/records/:source/:table/:recordId/history` (el resumen abarca todo el registro, en cada página). */
export interface RecordHistoryResponse {
  record: {
    source: AuditSource;
    module: string;
    table: string;
    recordId: string;
    currentVersion: number;
    createdAt: string;
    createdBy: string;
    lastChangedAt: string;
    lastChangedBy: string;
    deleted: boolean;
  };
  summary: {
    changes: number;
    fieldsTouched: number;
    additions: number;
    deletions: number;
    contributors: { actor: string; count: number }[];
  };
  /** Más reciente primero. */
  items: DataChangeItem[];
  nextCursor: string | null;
}

/** `GET /audit/records/.../compare?from=&to=`: estado reconstruido por versión. */
export interface RecordComparison {
  from: number;
  to: number;
  fields: FieldDiff[];
}

/** `GET /audit/traces/:traceId`. */
export interface AuditTrace {
  traceId: string;
  events: AuditEventItem[];
  dataChanges: DataChangeItem[];
  logsUrl?: string | undefined;
}

export type VerifyScope = 'events' | 'data' | 'all';

/** Un resultado por fuente y ámbito (`all` se desglosa en `events` y `data`). */
export interface VerifyItem {
  source: AuditSource;
  scope: Exclude<VerifyScope, 'all'>;
  ok: boolean;
  checked: number;
  brokenAt?: { seq: number; code: string } | undefined;
  verifiedAt: string;
  /** `unavailable`: la fuente no respondió (no es una cadena rota). */
  error?: 'unavailable' | undefined;
}

/** `GET /audit/config`. */
export interface AuditConfig {
  logsUrlTemplate?: string | undefined;
  guardian: { enabled: boolean; url?: string | undefined };
}

/** Página por cursor del contrato HTTP. */
export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}
