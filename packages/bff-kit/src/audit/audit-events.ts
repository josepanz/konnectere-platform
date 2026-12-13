import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { AuditEventInput } from '@josepanz/konnectere-contracts';
import type { DataAuditConfig } from './config.js';
import { currentAuditTransaction } from './context.js';
import type { FetchLike } from './data-audit.relay.js';
import {
  AUDIT_FETCH,
  DATA_AUDIT_CLIENT,
  DATA_AUDIT_CONFIG,
  type RawQueryClient,
  type TransactionalClient,
} from './types.js';

export type AuditEventDraft = Omit<AuditEventInput, 'eventId' | 'occurredAt'> &
  Partial<Pick<AuditEventInput, 'eventId' | 'occurredAt'>>;

/** Destino de los eventos de auditoría. La emisión nunca debe romper la request. */
export interface AuditEventSink {
  emit(event: AuditEventDraft): void | Promise<void>;
}

/** No hace nada (eventos desactivados o módulo no registrado). */
export class NoopAuditEventSink implements AuditEventSink {
  emit(): void {
    /* sin destino configurado */
  }
}

/**
 * Outbox transaccional: inserta el evento en `audit_event_outbox` dentro de la transacción auditada
 * en curso (si la hay; la inserción va en un SAVEPOINT, así un fallo no aborta la transacción del
 * negocio) o en una propia. `event_id` es la clave: reemitir el mismo evento no lo duplica.
 */
@Injectable()
export class OutboxAuditEventSink implements AuditEventSink {
  private readonly logger = new Logger(OutboxAuditEventSink.name);

  constructor(@Inject(DATA_AUDIT_CLIENT) private readonly client: TransactionalClient) {}

  async emit(draft: AuditEventDraft): Promise<void> {
    const event: AuditEventInput = {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      ...draft,
    };
    const tx = currentAuditTransaction();
    try {
      if (tx) await this.insertInSavepoint(tx, event);
      else await this.insert(this.client, event);
    } catch (error) {
      this.logger.warn(
        `no se pudo registrar el evento ${event.code} en el outbox: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async insertInSavepoint(tx: RawQueryClient, event: AuditEventInput): Promise<void> {
    await tx.$queryRawUnsafe('SAVEPOINT knx_audit_outbox');
    try {
      await this.insert(tx, event);
      await tx.$queryRawUnsafe('RELEASE SAVEPOINT knx_audit_outbox');
    } catch (error) {
      await tx.$queryRawUnsafe('ROLLBACK TO SAVEPOINT knx_audit_outbox');
      throw error;
    }
  }

  private async insert(client: RawQueryClient, event: AuditEventInput): Promise<void> {
    await client.$queryRawUnsafe(
      `INSERT INTO audit_event_outbox (event_id, payload) VALUES ($1, $2::jsonb)
       ON CONFLICT (event_id) DO NOTHING`,
      event.eventId,
      JSON.stringify(event),
    );
  }
}

export interface DispatchResult {
  sent: number;
  failed: number;
}

const BATCH = 100;

/**
 * Despachador del outbox: toma lotes con `FOR UPDATE SKIP LOCKED` (varias réplicas no se pisan),
 * los envía a admin-bff (`POST AUDIT_EVENTS_INGEST_URL`) y borra los enviados. Ante un fallo
 * aplica backoff exponencial (5 s, 10 s, ... hasta 1 h) y tras `AUDIT_EVENTS_MAX_ATTEMPTS`
 * marca el evento como `dead` (queda en la tabla para inspección). admin-bff deduplica por
 * `source + eventId`, por lo que reenviar es seguro.
 */
@Injectable()
export class AuditEventDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuditEventDispatcher.name);
  private readonly fetchImpl: FetchLike;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(DATA_AUDIT_CLIENT) private readonly client: TransactionalClient,
    @Inject(DATA_AUDIT_CONFIG) private readonly config: DataAuditConfig,
    @Optional() @Inject(AUDIT_FETCH) fetchImpl?: FetchLike,
  ) {
    this.fetchImpl = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  onModuleInit(): void {
    if (!this.config.events.enabled) return;
    this.timer = setInterval(() => void this.tick(), this.config.events.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.dispatchOnce();
    } catch (error) {
      this.logger.warn(
        `despacho de eventos: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /** Una pasada: envía el siguiente lote vencido del outbox. */
  async dispatchOnce(): Promise<DispatchResult> {
    const { url, timeoutMs, maxAttempts } = this.config.events;
    if (!url) return { sent: 0, failed: 0 };
    return this.client.$transaction(
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<Array<{ event_id: string; payload: unknown }>>(
          `SELECT event_id, payload FROM audit_event_outbox
            WHERE NOT dead AND next_attempt_at <= CURRENT_TIMESTAMP
            ORDER BY created_at, event_id LIMIT $1 FOR UPDATE SKIP LOCKED`,
          BATCH,
        );
        if (rows.length === 0) return { sent: 0, failed: 0 };
        const ids = rows.map((row) => row.event_id);
        try {
          await this.post(
            url,
            rows.map((r) => (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload)),
          );
        } catch (error) {
          await tx.$queryRawUnsafe(
            `UPDATE audit_event_outbox SET attempts = attempts + 1,
               next_attempt_at = CURRENT_TIMESTAMP
                 + least(power(2, attempts) * interval '5 seconds', interval '1 hour'),
               dead = attempts + 1 >= $2, last_error = left($3, 500)
             WHERE event_id = ANY($1::text[])`,
            ids,
            maxAttempts,
            error instanceof Error ? error.message : String(error),
          );
          return { sent: 0, failed: ids.length };
        }
        await tx.$queryRawUnsafe(
          'DELETE FROM audit_event_outbox WHERE event_id = ANY($1::text[])',
          ids,
        );
        return { sent: ids.length, failed: 0 };
      },
      { timeout: timeoutMs + 10_000, maxWait: 5000 },
    );
  }

  private async post(url: string, events: unknown[]): Promise<void> {
    const { apiKey, timeoutMs } = this.config.events;
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
      body: JSON.stringify({ source: this.config.source, events }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`admin-bff respondió ${response.status}`);
  }
}
