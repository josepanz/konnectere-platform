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
import type { FetchLike } from './data-audit.relay.js';
import { AUDIT_FETCH, DATA_AUDIT_CONFIG } from './types.js';

/** Destino de los eventos de auditoría. La emisión nunca debe romper la request. */
export interface AuditEventSink {
  emit(event: Omit<AuditEventInput, 'eventId' | 'occurredAt'> & Partial<AuditEventInput>): void;
}

/** No hace nada (eventos desactivados o módulo no registrado). */
export class NoopAuditEventSink implements AuditEventSink {
  emit(): void {
    /* sin destino configurado */
  }
}

interface QueueItem {
  event: AuditEventInput;
  attempts: number;
}

export const MAX_QUEUE = 1000;
export const MAX_ATTEMPTS = 8;
const BATCH = 100;
const FLUSH_MS = 3000;

/**
 * Envía eventos a admin-bff (`POST AUDIT_EVENTS_INGEST_URL`) con cola en memoria acotada y
 * reintentos. Best-effort: ante una caída se reintenta hasta `MAX_ATTEMPTS` y luego se descarta
 * con un aviso; los eventos llevan `eventId`, así que admin-bff deduplica por `source + eventId`.
 */
@Injectable()
export class HttpAuditEventSink implements AuditEventSink, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HttpAuditEventSink.name);
  private queue: QueueItem[] = [];
  private readonly fetchImpl: FetchLike;
  private timer?: NodeJS.Timeout;
  private flushing = false;

  constructor(
    @Inject(DATA_AUDIT_CONFIG) private readonly config: DataAuditConfig,
    @Optional() @Inject(AUDIT_FETCH) fetchImpl?: FetchLike,
  ) {
    this.fetchImpl = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  get pending(): number {
    return this.queue.length;
  }

  emit(partial: Parameters<AuditEventSink['emit']>[0]): void {
    const event: AuditEventInput = {
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      ...partial,
    };
    this.queue.push({ event, attempts: 0 });
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    void this.flush();
  }

  /** Envía un lote; los fallos vuelven a la cola. */
  async flush(): Promise<void> {
    const { url, apiKey, timeoutMs } = this.config.events;
    if (this.flushing || !url || this.queue.length === 0) return;
    this.flushing = true;
    const batch = this.queue.splice(0, BATCH);
    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
        body: JSON.stringify({ source: this.config.source, events: batch.map((i) => i.event) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`admin-bff respondió ${response.status}`);
    } catch (error) {
      this.requeue(batch, error);
    } finally {
      this.flushing = false;
    }
  }

  private requeue(batch: QueueItem[], error: unknown): void {
    const retry = batch
      .map((item) => ({ ...item, attempts: item.attempts + 1 }))
      .filter((item) => item.attempts < MAX_ATTEMPTS);
    const dropped = batch.length - retry.length;
    if (dropped > 0)
      this.logger.warn(
        `se descartaron ${dropped} eventos de auditoría tras ${MAX_ATTEMPTS} intentos`,
      );
    this.queue = [...retry, ...this.queue].slice(-MAX_QUEUE);
    this.logger.debug(
      `eventos de auditoría pendientes: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
