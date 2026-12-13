// Contexto de auditoría por transacción. Patrón: contexto ambiente (AsyncLocalStorage) + helper que
// abre la transacción y fija los GUC `knx.*` con `set_config(..., true)` (valen solo dentro de la
// transacción). Sin contexto, el trigger registra `system:<application_name>`.
import { AsyncLocalStorage } from 'node:async_hooks';
import { ACTOR_MAX, REASON_MAX, USER_AGENT_MAX, cleanText } from './sanitize.js';
import type { RawQueryClient, TransactionalClient } from './types.js';

export interface AuditContext {
  /** Quien cambia: `user:<id>`, `service:<id>` o `system:<nombre>`. Vacío = el trigger usa `system:<application_name>`. */
  actor: string;
  reason?: string | undefined;
  /** Normalmente el `X-Request-Id`. */
  traceId?: string | undefined;
  /** IP (se guarda enmascarada si se la pasa por `maskIp`; el interceptor ya lo hace). */
  ip?: string | undefined;
  userAgent?: string | undefined;
  /** Origen del cambio (`http`, `job`, `m2m`...). Disponible para triggers propios como `knx.source`. */
  source?: string | undefined;
}

const storage = new AsyncLocalStorage<AuditContext>();
const txStorage = new AsyncLocalStorage<RawQueryClient>();

/**
 * Transacción auditada en curso (la abierta por `withAuditContext`, `DataAuditService.run` o la
 * extensión `auditPrisma`). La usan el outbox de eventos (para insertar en la misma transacción) y
 * la extensión (para no abrir una transacción anidada).
 */
export function currentAuditTransaction(): RawQueryClient | undefined {
  return txStorage.getStore();
}

export function runInAuditTransaction<T>(tx: RawQueryClient, fn: () => T): T {
  return txStorage.run(tx, fn);
}

export function runWithAuditContext<T>(ctx: AuditContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentAuditContext(): AuditContext | undefined {
  return storage.getStore();
}

/** SQL y parámetros que fijan los GUC `knx.*` (valen solo dentro de la transacción en curso). */
export const SET_CONTEXT_SQL = `SELECT set_config('knx.actor', $1, true), set_config('knx.reason', $2, true),
            set_config('knx.trace_id', $3, true), set_config('knx.ip', $4, true),
            set_config('knx.user_agent', $5, true), set_config('knx.source', $6, true)`;

export function contextParams(ctx: AuditContext): string[] {
  return [
    cleanText(ctx.actor, ACTOR_MAX),
    cleanText(ctx.reason, REASON_MAX),
    cleanText(ctx.traceId, 128),
    cleanText(ctx.ip, 64),
    cleanText(ctx.userAgent, USER_AGENT_MAX),
    cleanText(ctx.source, 32),
  ];
}

/** Fija el contexto en la transacción abierta `tx` (un valor vacío limpia el ajuste). */
export async function applyAuditContext(tx: RawQueryClient, ctx: AuditContext): Promise<void> {
  await tx.$queryRawUnsafe(SET_CONTEXT_SQL, ...contextParams(ctx));
}

/**
 * `withAuditContext(prisma, ctx, fn)`: abre una transacción, fija el contexto y ejecuta `fn`. Es la
 * forma explícita para jobs, M2M y scripts; en requests HTTP el interceptor deja el contexto
 * ambiente y `DataAuditService.run` lo toma.
 */
export function withAuditContext<T, Tx extends RawQueryClient>(
  client: TransactionalClient<Tx>,
  ctx: AuditContext,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return runWithAuditContext(ctx, () =>
    client.$transaction(async (tx) => {
      await applyAuditContext(tx, ctx);
      return runInAuditTransaction(tx, () => fn(tx));
    }),
  );
}
