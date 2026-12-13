import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { DataChange } from '@josepanz/konnectere-contracts';
import type { DataAuditConfig } from './config.js';
import { DataAuditService, type RelayCursor } from './data-audit.service.js';
import {
  AUDIT_FETCH,
  DATA_AUDIT_CLIENT,
  DATA_AUDIT_CONFIG,
  type RawQueryClient,
  type TransactionalClient,
} from './types.js';

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number }>;

export interface RelayResult {
  /** Filas enviadas en esta pasada. */
  sent: number;
  /** Cursor `(tx_id, seq)` persistido tras la pasada. */
  cursor: RelayCursor;
  /** `false` si otra réplica tenía el lock. */
  locked: boolean;
}

const LOCK_KEY = 'knx.data_audit_relay';

/**
 * Relay opcional: empuja `data_audit_log` a admin-bff (`POST DATA_AUDIT_RELAY_URL`) con un cursor
 * persistido (`data_audit_relay_cursor`). Es idempotente: admin-bff deduplica por `source + seq`,
 * así que reintentar un lote no duplica. Un lock transaccional evita que dos réplicas envíen a la vez.
 * Si el envío falla, el cursor no avanza y se reintenta en el siguiente ciclo (no bloquea la app).
 */
@Injectable()
export class DataAuditRelay implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataAuditRelay.name);
  private readonly fetchImpl: FetchLike;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(DATA_AUDIT_CLIENT) private readonly client: TransactionalClient,
    @Inject(DATA_AUDIT_CONFIG) private readonly config: DataAuditConfig,
    private readonly service: DataAuditService,
    @Optional() @Inject(AUDIT_FETCH) fetchImpl?: FetchLike,
  ) {
    this.fetchImpl = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  onModuleInit(): void {
    if (!this.config.relay.enabled) return;
    this.timer = setInterval(() => void this.tick(), this.config.relay.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      let result: RelayResult;
      do {
        result = await this.relayOnce();
      } while (result.sent >= this.config.relay.batchSize);
    } catch (error) {
      this.logger.warn(
        `relay de auditoría: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  /** Una pasada: lee el cursor, envía el siguiente lote y lo avanza si admin-bff respondió 2xx. */
  async relayOnce(): Promise<RelayResult> {
    const { url, apiKey, batchSize, timeoutMs } = this.config.relay;
    if (!url) return { sent: 0, cursor: { txId: 0, seq: 0 }, locked: true };
    return this.client.$transaction(
      async (tx) => {
        const lock = await tx.$queryRawUnsafe<Array<{ ok: boolean }>>(
          'SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok',
          LOCK_KEY,
        );
        if (!lock[0]?.ok) return { sent: 0, cursor: { txId: 0, seq: 0 }, locked: false };
        const cursor = await this.readCursor(tx);
        const { changes, last } = await this.service.changesAfter(cursor, batchSize, tx);
        if (changes.length === 0) return { sent: 0, cursor, locked: true };
        await this.post(url, apiKey, timeoutMs, changes);
        await tx.$queryRawUnsafe(
          `INSERT INTO data_audit_relay_cursor (source, last_tx_id, last_seq, updated_at)
           VALUES ($1, $2::bigint, $3::bigint, CURRENT_TIMESTAMP)
           ON CONFLICT (source) DO UPDATE SET last_tx_id = EXCLUDED.last_tx_id,
             last_seq = EXCLUDED.last_seq, updated_at = CURRENT_TIMESTAMP`,
          this.config.source,
          last.txId,
          last.seq,
        );
        return { sent: changes.length, cursor: last, locked: true };
      },
      { timeout: timeoutMs + 10_000, maxWait: 5000 },
    );
  }

  private async readCursor(tx: RawQueryClient): Promise<RelayCursor> {
    const rows = await tx.$queryRawUnsafe<
      Array<{ last_tx_id: bigint | number | string; last_seq: bigint | number | string }>
    >(
      'SELECT last_tx_id, last_seq FROM data_audit_relay_cursor WHERE source = $1',
      this.config.source,
    );
    return { txId: Number(rows[0]?.last_tx_id ?? 0), seq: Number(rows[0]?.last_seq ?? 0) };
  }

  private async post(
    url: string,
    apiKey: string | undefined,
    timeoutMs: number,
    changes: DataChange[],
  ): Promise<void> {
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      },
      body: JSON.stringify({ source: this.config.source, changes }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`admin-bff respondió ${response.status}`);
  }
}
