import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataAuditRelay, type FetchLike } from './data-audit.relay.js';
import { DataAuditService } from './data-audit.service.js';
import { AuditEventDispatcher, OutboxAuditEventSink } from './audit-events.js';
import { runWithAuditContext } from './context.js';
import { dataAuditConfigFromEnv } from './config.js';
import { buildAuditMigrationSql } from './migration.js';
import { PG_URL, type PgTestClient, createSchema, pgTestClient } from './pg.testing.js';

const d = PG_URL ? describe : describe.skip;

d('DataAuditService y DataAuditRelay (PostgreSQL real)', () => {
  let db: PgTestClient;
  let drop: () => Promise<void>;
  let service: DataAuditService;
  const config = dataAuditConfigFromEnv({
    DATA_AUDIT_ENABLED: 'true',
    AUDIT_SOURCE_ID: 'crm-bff',
    DATA_AUDIT_RELAY_ENABLED: 'true',
    DATA_AUDIT_RELAY_URL: 'http://admin-bff/internal/data-changes',
    DATA_AUDIT_RELAY_BATCH_SIZE: '2',
  });

  beforeEach(async () => {
    const s = await createSchema();
    drop = s.drop;
    db = pgTestClient(s.schema);
    await db.query(
      'CREATE TABLE contact (id serial PRIMARY KEY, name text, email text, secret_key text)',
    );
    await db.query(buildAuditMigrationSql({ tables: [{ name: 'contact' }] }));
    service = new DataAuditService(db, config);
  });
  afterEach(async () => {
    await db.pool.end();
    await drop();
  });

  const seed = async (): Promise<void> => {
    await runWithAuditContext({ actor: 'user:1', reason: 'alta', traceId: 'trace-aaaa1111' }, () =>
      service.run((tx) =>
        tx.$queryRawUnsafe(`INSERT INTO contact(name, email) VALUES ('Ana', 'a@x.com')`),
      ),
    );
    await runWithAuditContext(
      { actor: 'user:2', reason: 'cambio de correo', traceId: 'trace-bbbb2222' },
      () =>
        service.run((tx) =>
          tx.$queryRawUnsafe(`UPDATE contact SET email = 'b@x.com', secret_key = 's'`),
        ),
    );
    await service.run((tx) => tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('Beto')`), {
      actor: 'service:crm',
      source: 'job',
    });
  };

  it('run toma el contexto ambiente y permite sobrescribirlo', async () => {
    await seed();
    const page = await service.list();
    expect(page.items.map((c) => [c.actor, c.operation])).toEqual([
      ['service:crm', 'I'],
      ['user:2', 'U'],
      ['user:1', 'I'],
    ]);
    expect(page.items[1]).toMatchObject({
      source: 'crm-bff',
      reason: 'cambio de correo',
      traceId: 'trace-bbbb2222',
      table: 'contact',
      recordId: '1',
    });
    expect(typeof page.items[0]?.seq).toBe('number');
    expect(page.items[0]?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it('list filtra y pagina con nextBefore', async () => {
    await seed();
    expect((await service.list({ actor: 'user:2' })).items).toHaveLength(1);
    expect((await service.list({ traceId: 'trace-aaaa1111' })).items[0]?.actor).toBe('user:1');
    expect((await service.list({ table: 'contact', recordId: '2' })).items).toHaveLength(1);
    expect((await service.list({ from: new Date(Date.now() + 3_600_000) })).items).toHaveLength(0);
    expect(
      (await service.list({ to: new Date(Date.now() + 3_600_000), limit: 100 })).items,
    ).toHaveLength(3);
    const p1 = await service.list({ limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextBefore).toBe(p1.items[1]?.seq);
    const p2 = await service.list({ limit: 2, before: p1.nextBefore });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextBefore).toBeUndefined();
  });

  it('history devuelve las versiones con diff por campo y campos ocultos', async () => {
    await seed();
    const history = await service.history('contact', '1');
    expect(history).toMatchObject({ source: 'crm-bff', table: 'contact', recordId: '1' });
    expect(history.versions.map((v) => v.change.audVersion)).toEqual([1, 2]);
    expect(history.versions[1]?.diff).toEqual([
      { field: 'email', before: 'a@x.com', after: 'b@x.com', change: 'modified', redacted: false },
      {
        field: 'secret_key',
        before: undefined,
        after: undefined,
        change: 'modified',
        redacted: true,
      },
    ]);
  });

  it('verify mapea el resultado de la base', async () => {
    await seed();
    expect(await service.verify()).toMatchObject({
      source: 'crm-bff',
      scope: 'global',
      ok: true,
      checked: 3,
    });
    expect(await service.verify({ table: 'contact', recordId: '1' })).toMatchObject({
      scope: 'record',
      ok: true,
      checked: 2,
    });
    await db.query('ALTER TABLE contact DISABLE TRIGGER USER');
    await db.query(`UPDATE contact SET name = 'HACK' WHERE id = 2`);
    const bad = await service.verify();
    expect(bad).toMatchObject({
      ok: false,
      failure: 'LIVE_ROW_MISMATCH',
      table: 'contact',
      recordId: '2',
    });
    expect(typeof bad.brokenAtSeq).toBe('number');
  });

  it('valida identificadores y parámetros', async () => {
    await expect(service.list({ table: 'x; DROP TABLE contact' })).rejects.toBeInstanceOf(
      RangeError,
    );
    await expect(service.history('a b', '1')).rejects.toBeInstanceOf(RangeError);
    await expect(service.verify({ table: 'contact' })).rejects.toBeInstanceOf(RangeError);
    await expect(service.verify({ table: 'contact; x', recordId: '1' })).rejects.toBeInstanceOf(
      RangeError,
    );
  });

  describe('relay', () => {
    const ok: FetchLike = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    beforeEach(() => vi.mocked(ok).mockClear());

    it('envía por lotes, avanza el cursor (tx_id, seq) y no reenvía', async () => {
      await seed();
      const relay = new DataAuditRelay(db, config, service, ok);
      expect(await relay.relayOnce()).toMatchObject({ sent: 2, locked: true, cursor: { seq: 2 } });
      expect(await relay.relayOnce()).toMatchObject({ sent: 1, cursor: { seq: 3 } });
      const idle = await relay.relayOnce();
      expect(idle).toMatchObject({ sent: 0, cursor: { seq: 3 } });
      expect(ok).toHaveBeenCalledTimes(2);
      const [url, init] = vi.mocked(ok).mock.calls[0] as Parameters<FetchLike>;
      expect(url).toBe('http://admin-bff/internal/data-changes');
      const body = JSON.parse(init.body) as {
        source: string;
        changes: Array<{ seq: number; rowHash: string; origin: string | null }>;
      };
      expect(body.source).toBe('crm-bff');
      expect(body.changes.map((c) => c.seq)).toEqual([1, 2]);
      expect(body.changes[0]?.rowHash).toMatch(/^[a-f0-9]{64}$/);
      const [cursor] = await db.query<{ last_seq: string; last_tx_id: string }>(
        `SELECT last_seq, last_tx_id FROM data_audit_relay_cursor WHERE source = 'crm-bff'`,
      );
      expect(cursor?.last_seq).toBe('3');
      expect(Number(cursor?.last_tx_id)).toBe(idle.cursor.txId);
    });

    it('no se saltea filas de una transacción lenta que confirma después de otra con seq mayor', async () => {
      const slow = await db.pool.connect();
      await slow.query('BEGIN');
      await slow.query(`INSERT INTO contact(name) VALUES ('lenta')`); // seq 1, tx abierta
      await service.run((tx) => tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('rapida')`), {
        actor: 'user:r',
      }); // seq 2, ya confirmada
      const relay = new DataAuditRelay(db, config, service, ok);
      // Mientras la lenta siga abierta no se envía nada (enviar seq 2 haría que el cursor saltee seq 1).
      expect(await relay.relayOnce()).toMatchObject({ sent: 0 });
      await slow.query('COMMIT');
      slow.release();
      const sent: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        await relay.relayOnce();
      }
      for (const call of vi.mocked(ok).mock.calls) {
        sent.push(
          ...(JSON.parse(call[1].body) as { changes: Array<{ seq: number }> }).changes.map(
            (c) => c.seq,
          ),
        );
      }
      expect(sent.sort()).toEqual([1, 2]);
    });

    it('si admin-bff falla el cursor no avanza y el reintento reenvía el mismo lote', async () => {
      await seed();
      const failing: FetchLike = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValue({ ok: true, status: 200 });
      const relay = new DataAuditRelay(db, config, service, failing);
      await expect(relay.relayOnce()).rejects.toThrow('503');
      expect(await db.query('SELECT * FROM data_audit_relay_cursor')).toHaveLength(0);
      expect(await relay.relayOnce()).toMatchObject({ sent: 2, cursor: { seq: 2 } });
      const bodies = vi
        .mocked(failing)
        .mock.calls.map((c) =>
          (JSON.parse(c[1].body) as { changes: Array<{ seq: number }> }).changes.map((x) => x.seq),
        );
      expect(bodies).toEqual([
        [1, 2],
        [1, 2],
      ]);
    });

    it('con el lock tomado por otra réplica no envía', async () => {
      await seed();
      const holder = await db.pool.connect();
      await holder.query('BEGIN');
      await holder.query(`SELECT pg_advisory_xact_lock(hashtext('knx.data_audit_relay'))`);
      const relay = new DataAuditRelay(db, config, service, ok);
      expect(await relay.relayOnce()).toMatchObject({ sent: 0, locked: false });
      expect(ok).not.toHaveBeenCalled();
      await holder.query('ROLLBACK');
      holder.release();
    });

    it('sin URL no hace nada', async () => {
      const relay = new DataAuditRelay(
        db,
        dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'true' }),
        service,
        ok,
      );
      expect(await relay.relayOnce()).toMatchObject({ sent: 0 });
      expect(ok).not.toHaveBeenCalled();
    });
  });

  it('anchor crea el ancla y devuelve null si no hay filas nuevas', async () => {
    await seed();
    const anchor = await service.anchor();
    expect(anchor).toMatchObject({ rows: 3 });
    expect(anchor?.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(await service.anchor()).toBeNull();
    expect(await service.verify()).toMatchObject({ ok: true });
  });

  describe('outbox de eventos', () => {
    const evtConfig = dataAuditConfigFromEnv({
      DATA_AUDIT_ENABLED: 'true',
      AUDIT_SOURCE_ID: 'crm-bff',
      AUDIT_EVENTS_ENABLED: 'true',
      AUDIT_EVENTS_INGEST_URL: 'http://admin-bff/internal/audit-events',
      AUDIT_EVENTS_API_KEY: 'k',
      AUDIT_EVENTS_MAX_ATTEMPTS: '2',
    });
    const okFetch = (): FetchLike => vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const outbox = () =>
      db.query<{
        event_id: string;
        attempts: number;
        dead: boolean;
        last_error: string | null;
        next_attempt_at: Date;
      }>('SELECT * FROM audit_event_outbox ORDER BY created_at');
    const evt = {
      code: 'PERMISSION_DENIED',
      outcome: 'denied' as const,
      actor: 'user:1',
      resource: 'GET /x',
    };

    it('inserta en una transacción propia, de forma idempotente por eventId', async () => {
      const sink = new OutboxAuditEventSink(db);
      await sink.emit({ ...evt, eventId: 'e-1' });
      await sink.emit({ ...evt, eventId: 'e-1' });
      expect((await outbox()).map((r) => r.event_id)).toEqual(['e-1']);
    });

    it('dentro de la transacción de negocio: confirma con ella y se descarta si hace rollback', async () => {
      const sink = new OutboxAuditEventSink(db);
      await service.run(async () => {
        await sink.emit({ ...evt, eventId: 'e-ok' });
      });
      await expect(
        service.run(async () => {
          await sink.emit({ ...evt, eventId: 'e-rollback' });
          throw new Error('falla el negocio');
        }),
      ).rejects.toThrow('negocio');
      expect((await outbox()).map((r) => r.event_id)).toEqual(['e-ok']);
    });

    it('un fallo del outbox no aborta la transacción de negocio (savepoint)', async () => {
      const sink = new OutboxAuditEventSink(db);
      await db.query('ALTER TABLE audit_event_outbox RENAME TO audit_event_outbox_x');
      await service.run(async (tx) => {
        await sink.emit({ ...evt, eventId: 'e-1' });
        await tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('sigue')`);
      });
      expect(await db.query('SELECT 1 FROM contact')).toHaveLength(1);
    });

    it('el despachador envía, borra lo enviado y firma con source y api key', async () => {
      const sink = new OutboxAuditEventSink(db);
      await sink.emit({ ...evt, eventId: 'e-1' });
      await sink.emit({ ...evt, eventId: 'e-2' });
      const fetchMock = okFetch();
      const dispatcher = new AuditEventDispatcher(db, evtConfig, fetchMock);
      expect(await dispatcher.dispatchOnce()).toEqual({ sent: 2, failed: 0 });
      expect(await outbox()).toHaveLength(0);
      const [url, init] = vi.mocked(fetchMock).mock.calls[0] as Parameters<FetchLike>;
      expect(url).toBe('http://admin-bff/internal/audit-events');
      expect(init.headers['x-api-key']).toBe('k');
      const body = JSON.parse(init.body) as { source: string; events: Array<{ eventId: string }> };
      expect(body.source).toBe('crm-bff');
      expect(body.events.map((e) => e.eventId)).toEqual(['e-1', 'e-2']);
      expect(await dispatcher.dispatchOnce()).toEqual({ sent: 0, failed: 0 });
    });

    it('ante un fallo aplica backoff, conserva el evento y lo marca dead al agotar intentos', async () => {
      await new OutboxAuditEventSink(db).emit({ ...evt, eventId: 'e-1' });
      const failing: FetchLike = vi.fn().mockResolvedValue({ ok: false, status: 503 });
      const dispatcher = new AuditEventDispatcher(db, evtConfig, failing);
      expect(await dispatcher.dispatchOnce()).toEqual({ sent: 0, failed: 1 });
      const [first] = await outbox();
      expect(first).toMatchObject({ attempts: 1, dead: false });
      expect(first?.last_error).toContain('503');
      expect(first!.next_attempt_at.getTime()).toBeGreaterThan(Date.now());
      // Con el backoff vigente no se reintenta.
      expect(await dispatcher.dispatchOnce()).toEqual({ sent: 0, failed: 0 });
      await db.query(`UPDATE audit_event_outbox SET next_attempt_at = now() - interval '1 second'`);
      expect(await dispatcher.dispatchOnce()).toEqual({ sent: 0, failed: 1 });
      expect((await outbox())[0]).toMatchObject({ attempts: 2, dead: true });
      await db.query(`UPDATE audit_event_outbox SET next_attempt_at = now() - interval '1 second'`);
      expect(await dispatcher.dispatchOnce()).toEqual({ sent: 0, failed: 0 });
    });

    it('un reintento exitoso entrega el mismo eventId (idempotencia para admin-bff)', async () => {
      await new OutboxAuditEventSink(db).emit({ ...evt, eventId: 'e-1' });
      const fetchMock: FetchLike = vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 500 })
        .mockResolvedValue({ ok: true, status: 200 });
      const dispatcher = new AuditEventDispatcher(db, evtConfig, fetchMock);
      await dispatcher.dispatchOnce();
      await db.query(`UPDATE audit_event_outbox SET next_attempt_at = now() - interval '1 second'`);
      await dispatcher.dispatchOnce();
      const ids = vi
        .mocked(fetchMock)
        .mock.calls.map(
          (c) =>
            (JSON.parse(c[1].body) as { events: Array<{ eventId: string }> }).events[0]?.eventId,
        );
      expect(ids).toEqual(['e-1', 'e-1']);
      expect(await outbox()).toHaveLength(0);
    });

    it('SKIP LOCKED: dos despachadores concurrentes no envían el mismo evento', async () => {
      const sink = new OutboxAuditEventSink(db);
      for (let i = 0; i < 6; i += 1) await sink.emit({ ...evt, eventId: `e-${i}` });
      const seen: string[] = [];
      const slowFetch: FetchLike = vi.fn(async (_url, init) => {
        seen.push(
          ...(JSON.parse(init.body) as { events: Array<{ eventId: string }> }).events.map(
            (e) => e.eventId,
          ),
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
        return { ok: true, status: 200 };
      });
      const results = await Promise.all([
        new AuditEventDispatcher(db, evtConfig, slowFetch).dispatchOnce(),
        new AuditEventDispatcher(db, evtConfig, slowFetch).dispatchOnce(),
      ]);
      expect(results.reduce((n, r) => n + r.sent, 0)).toBe(6);
      expect(seen.sort()).toEqual(['e-0', 'e-1', 'e-2', 'e-3', 'e-4', 'e-5']);
    });
  });
});
