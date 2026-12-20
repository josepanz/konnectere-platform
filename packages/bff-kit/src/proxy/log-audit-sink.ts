import { randomUUID } from 'node:crypto';
import type { AuditEventDraft, AuditEventSink } from '../audit/audit-events.js';

/**
 * Destino de auditoría para BFFs sin base de datos (el proxy): una línea JSON por evento en stdout
 * (`{"audit":true,"code":"PROXY_MUTATION",...}`), lista para recolectar con el agente de logs. Mismo formato de
 * evento que el outbox (`eventId`, `occurredAt`, `traceId`), así un recolector puede reenviarlo a la auditoría central.
 */
export class LogAuditEventSink implements AuditEventSink {
  constructor(
    private readonly write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  ) {}

  emit(draft: AuditEventDraft): void {
    this.write(
      JSON.stringify({
        audit: true,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        ...draft,
      }),
    );
  }
}
