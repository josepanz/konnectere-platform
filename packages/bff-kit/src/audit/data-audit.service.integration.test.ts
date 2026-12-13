import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataAuditRelay, type FetchLike } from './data-audit.relay.js';
import { DataAuditService } from './data-audit.service.js';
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

    it('envía por lotes, avanza el cursor y no reenvía', async () => {
      await seed();
      const relay = new DataAuditRelay(db, config, service, ok);
      expect(await relay.relayOnce()).toEqual({ sent: 2, cursor: 2, locked: true });
      expect(await relay.relayOnce()).toEqual({ sent: 1, cursor: 3, locked: true });
      expect(await relay.relayOnce()).toEqual({ sent: 0, cursor: 3, locked: true });
      expect(ok).toHaveBeenCalledTimes(2);
      const [url, init] = vi.mocked(ok).mock.calls[0] as Parameters<FetchLike>;
      expect(url).toBe('http://admin-bff/internal/data-changes');
      const body = JSON.parse(init.body) as {
        source: string;
        changes: Array<{ seq: number; rowHash: string }>;
      };
      expect(body.source).toBe('crm-bff');
      expect(body.changes.map((c) => c.seq)).toEqual([1, 2]);
      expect(body.changes[0]?.rowHash).toMatch(/^[a-f0-9]{64}$/);
      const [cursor] = await db.query<{ last_seq: string }>(
        `SELECT last_seq FROM data_audit_relay_cursor WHERE source = 'crm-bff'`,
      );
      expect(cursor?.last_seq).toBe('3');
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
      expect(await relay.relayOnce()).toMatchObject({ sent: 2, cursor: 2 });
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
});
