// Integración del SQL contra un PostgreSQL real (KNX_AUDIT_PG_URL; sin la variable se omite).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildAuditMigrationSql } from './migration.js';
import { PG_URL, type PgTestClient, createSchema, pgTestClient } from './pg.testing.js';
import { withAuditContext } from './context.js';

const d = PG_URL ? describe : describe.skip;

interface LogRow {
  seq: string;
  record_id: string;
  operation: string;
  aud_version: number;
  changed_columns: string[];
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  actor: string;
  reason: string | null;
  trace_id: string | null;
  ip: string | null;
  user_agent: string | null;
  checksum: string;
  prev_signature: string;
  change_signature: string;
  prev_row_hash: string;
  row_hash: string;
}

const TABLE = `CREATE TABLE contact (
  id serial PRIMARY KEY, name text NOT NULL, email text, password_hash text, api_token text,
  vault_encrypted text, internal_note text, visits int DEFAULT 0, updated_at timestamptz DEFAULT now())`;

d('data-audit SQL (PostgreSQL real)', () => {
  let db: PgTestClient;
  let drop: () => Promise<void>;
  const log = (): Promise<LogRow[]> => db.query<never>('SELECT * FROM data_audit_log ORDER BY seq');
  const verify = async (table?: string, record?: string): Promise<Record<string, unknown>> =>
    (
      await db.query<{ v: Record<string, unknown> }>(
        'SELECT fn_knx_data_audit_verify($1, $2) AS v',
        [table ?? null, record ?? null],
      )
    )[0]!.v;
  // El trigger de guard se desactiva solo para simular una manipulación directa en la base.
  const tamper = async (table: string, sql: string): Promise<void> => {
    await db.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
    await db.query(sql);
    await db.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
  };

  beforeEach(async () => {
    const s = await createSchema();
    drop = s.drop;
    db = pgTestClient(s.schema, 'knx-it');
    await db.query(TABLE);
    await db.query(
      buildAuditMigrationSql({
        tables: [{ name: 'contact', volatile: ['visits'] }],
        redactions: [{ table: 'contact', column: 'internal_note' }],
      }),
    );
  });
  afterEach(async () => {
    await db.pool.end();
    await drop();
  });

  it('insert, update y delete generan versiones 1, 2 y 3', async () => {
    await db.query(`INSERT INTO contact(name, email) VALUES ('Ana', 'a@x.com')`);
    await db.query(`UPDATE contact SET email = 'b@x.com'`);
    await db.query(`DELETE FROM contact`);
    const rows = await log();
    expect(rows.map((r) => [r.operation, r.aud_version])).toEqual([
      ['I', 1],
      ['U', 2],
      ['D', 3],
    ]);
    expect(rows[1]?.changed_columns).toEqual(['email']);
    expect(rows[2]?.old_data).toMatchObject({ id: 1, name: 'Ana', email: 'b@x.com' });
    expect(rows[2]?.new_data).toBeNull();
    expect(rows[0]?.old_data).toBeNull();
  });

  it('completa las columnas de control en la fila', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('Ana')`);
    await db.query(`UPDATE contact SET name = 'Ana B'`);
    const [row] = await db.query<{
      created_by: string;
      last_changed_by: string;
      aud_version: number;
      checksum: string;
      change_signature: string;
      last_changed_at: Date;
    }>('SELECT * FROM contact');
    expect(row).toMatchObject({
      created_by: 'system:knx-it',
      last_changed_by: 'system:knx-it',
      aud_version: 2,
    });
    expect(row?.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(row?.last_changed_at).toBeInstanceOf(Date);
  });

  it('checksum y firmas se encadenan por registro', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('Ana')`);
    await db.query(`UPDATE contact SET name = 'B'`);
    await db.query(`UPDATE contact SET name = 'C'`);
    const rows = await log();
    expect(rows[0]?.prev_signature).toBe('');
    expect(rows[1]?.prev_signature).toBe(rows[0]?.change_signature);
    expect(rows[2]?.prev_signature).toBe(rows[1]?.change_signature);
    expect(new Set(rows.map((r) => r.checksum)).size).toBe(3);
    const [live] = await db.query<{ change_signature: string; checksum: string }>(
      'SELECT * FROM contact',
    );
    expect(live?.change_signature).toBe(rows[2]?.change_signature);
    expect(live?.checksum).toBe(rows[2]?.checksum);
    const [sig] = await db.query<{ s: string }>(
      `SELECT fn_knx_data_audit_signature($1, '1', $2, 3) AS s`,
      [rows[1]?.change_signature, rows[2]?.checksum],
    );
    expect(sig?.s).toBe(rows[2]?.change_signature);
  });

  it('la cadena de hashes es por registro: cada fila enlaza con la anterior del mismo registro', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('A'), ('B')`);
    await db.query(`UPDATE contact SET name = 'Z' WHERE id = 1`);
    const rows = await log();
    const rec1 = rows.filter((r) => r.record_id === '1');
    const rec2 = rows.filter((r) => r.record_id === '2');
    expect(rec1[0]?.prev_row_hash).toBe('0'.repeat(64));
    expect(rec1[1]?.prev_row_hash).toBe(rec1[0]?.row_hash);
    expect(rec2[0]?.prev_row_hash).toBe('0'.repeat(64));
  });

  it('un update sin cambios reales no versiona ni escribe log', async () => {
    await db.query(`INSERT INTO contact(name, email) VALUES ('Ana', 'a@x.com')`);
    const before = (
      await db.query<{ aud_version: number; checksum: string; last_changed_at: Date }>(
        'SELECT * FROM contact',
      )
    )[0];
    await db.query(`UPDATE contact SET name = 'Ana', email = 'a@x.com'`);
    await db.query(`UPDATE contact SET updated_at = now() + interval '1 day'`);
    const after = (
      await db.query<{ aud_version: number; checksum: string; last_changed_at: Date }>(
        'SELECT * FROM contact',
      )
    )[0];
    expect(await log()).toHaveLength(1);
    expect(after).toEqual(
      expect.objectContaining({ aud_version: before?.aud_version, checksum: before?.checksum }),
    );
    expect(after?.last_changed_at).toEqual(before?.last_changed_at);
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('un cambio solo en columnas volátiles sin actor no versiona; con actor sí', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('Ana')`);
    await db.query(`UPDATE contact SET visits = visits + 1`);
    expect(await log()).toHaveLength(1);
    await withAuditContext(db, { actor: 'user:7' }, (tx) =>
      tx.$queryRawUnsafe('UPDATE contact SET visits = visits + 1'),
    );
    const rows = await log();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ operation: 'U', aud_version: 2, actor: 'user:7' });
    // El checksum no depende de las columnas volátiles.
    expect(rows[1]?.checksum).toBe(rows[0]?.checksum);
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('guarda en el update solo las columnas cambiadas más la clave', async () => {
    await db.query(`INSERT INTO contact(name, email) VALUES ('Ana', 'a@x.com')`);
    await db.query(`UPDATE contact SET email = 'z@x.com'`);
    const row = (await log())[1];
    expect(row?.old_data).toEqual({ id: 1, email: 'a@x.com' });
    expect(row?.new_data).toEqual({ id: 1, email: 'z@x.com' });
  });

  it('redacta por convención y por tabla data_audit_redaction', async () => {
    await db.query(
      `INSERT INTO contact(name, password_hash, api_token, vault_encrypted, internal_note) VALUES ('Ana', 'h1', 't1', 'v1', 'n1')`,
    );
    await db.query(
      `UPDATE contact SET password_hash = 'h2', api_token = 't2', vault_encrypted = 'v2', internal_note = 'n2', name = 'Ana 2'`,
    );
    const [ins, upd] = await log();
    expect(Object.keys(ins?.new_data ?? {}).sort()).toEqual(['email', 'id', 'name', 'visits']);
    expect(upd?.new_data).toEqual({ id: 1, name: 'Ana 2' });
    expect(upd?.old_data).toEqual({ id: 1, name: 'Ana' });
    // El cambio de campos ocultos queda indicado, sin su valor.
    expect(upd?.changed_columns).toEqual([
      'api_token',
      'internal_note',
      'name',
      'password_hash',
      'vault_encrypted',
    ]);
    expect(JSON.stringify(await log())).not.toMatch(/h1|h2|t1|t2|v1|v2|n1|n2/);
  });

  it('el log es append-only: bloquea UPDATE, DELETE y TRUNCATE', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('Ana')`);
    for (const sql of [
      `UPDATE data_audit_log SET actor = 'x'`,
      'DELETE FROM data_audit_log',
      'TRUNCATE data_audit_log',
    ]) {
      await expect(db.query(sql)).rejects.toMatchObject({
        code: '23001',
        message: expect.stringContaining('append-only'),
      });
    }
    expect(await log()).toHaveLength(1);
  });

  it('la purga por retención es la única excepción, conserva la última versión y la cadena sigue verificando', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('A'), ('B')`);
    await db.query(`UPDATE contact SET name = 'Z' WHERE id = 1`);
    await db.query(`DELETE FROM contact WHERE id = 2`);
    const [n] = await db.query<{ n: string }>(
      `SELECT fn_knx_data_audit_purge(now() + interval '1 hour') AS n`,
    );
    // Se purgan la alta de 1 y las filas del registro 2 (alta y baja); queda la última versión del registro vivo.
    expect(Number(n?.n)).toBe(3);
    expect((await log()).map((r) => [r.operation, r.aud_version])).toEqual([['U', 2]]);
    expect(await verify()).toEqual({ ok: true, checked: 1 });
    // No queda abierta: un DELETE común sigue bloqueado y las nuevas versiones encadenan con la conservada.
    await expect(db.query('DELETE FROM data_audit_log')).rejects.toMatchObject({ code: '23001' });
    await db.query(`UPDATE contact SET name = 'Y' WHERE id = 1`);
    expect(await verify()).toEqual({ ok: true, checked: 2 });
  });

  it('verify: integridad correcta', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('A'), ('B')`);
    await db.query(`UPDATE contact SET name = 'Z'`);
    await db.query(`DELETE FROM contact WHERE id = 2`);
    expect(await verify()).toEqual({ ok: true, checked: 5 });
    expect(await verify('contact', '1')).toEqual({ ok: true, checked: 2 });
  });

  it('verify detecta una fila del log alterada', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('A')`);
    await db.query(`UPDATE contact SET name = 'B'`);
    await tamper(
      'data_audit_log',
      `UPDATE data_audit_log SET new_data = '{"id":1,"name":"X"}' WHERE seq = (SELECT max(seq) FROM data_audit_log)`,
    );
    expect(await verify()).toMatchObject({
      ok: false,
      failure: 'ROW_HASH_MISMATCH',
      table: 'contact',
      recordId: '1',
    });
    expect(await verify('contact', '1')).toMatchObject({ ok: false, failure: 'ROW_HASH_MISMATCH' });
  });

  it('verify detecta una fila del log eliminada', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('A')`);
    await db.query(`UPDATE contact SET name = 'B'`);
    await db.query(`UPDATE contact SET name = 'C'`);
    await db.query('ALTER TABLE data_audit_log DISABLE TRIGGER USER');
    await db.query(`DELETE FROM data_audit_log WHERE aud_version = 2`);
    const result = await verify();
    expect(result).toMatchObject({ ok: false, failure: 'PREV_HASH_MISMATCH' });
    expect(Number(result.brokenAtSeq)).toBe(3);
  });

  it('verify detecta una fila viva modificada sin pasar por el trigger', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('A')`);
    await tamper('contact', `UPDATE contact SET name = 'HACK'`);
    expect(await verify()).toMatchObject({
      ok: false,
      failure: 'LIVE_ROW_MISMATCH',
      table: 'contact',
      recordId: '1',
    });
    expect(await verify('contact', '1')).toMatchObject({ ok: false, failure: 'LIVE_ROW_MISMATCH' });
  });

  it('verify detecta una fila insertada sin pasar por el trigger', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('A')`);
    await tamper('contact', `INSERT INTO contact(name) VALUES ('fantasma')`);
    expect(await verify()).toMatchObject({
      ok: false,
      failure: 'LIVE_ROW_UNLOGGED',
      recordId: '2',
    });
  });

  it('el contexto actor/reason/traceId/ip/userAgent llega al log', async () => {
    await withAuditContext(
      db,
      {
        actor: 'user:42',
        reason: 'corrección',
        traceId: 'trace-1234',
        ip: '10.0.0.x',
        userAgent: 'Chrome / Windows',
      },
      (tx) => tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('Ana')`),
    );
    const [row] = await log();
    expect(row).toMatchObject({
      actor: 'user:42',
      reason: 'corrección',
      trace_id: 'trace-1234',
      ip: '10.0.0.x',
      user_agent: 'Chrome / Windows',
    });
    const [live] = await db.query<{ created_by: string; changed_reason: string }>(
      'SELECT * FROM contact',
    );
    expect(live).toMatchObject({ created_by: 'user:42', changed_reason: 'corrección' });
  });

  it('el contexto no se filtra a otra transacción y sin contexto cae en system:<application_name>', async () => {
    await withAuditContext(db, { actor: 'user:1', reason: 'r' }, (tx) =>
      tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('A')`),
    );
    await db.query(`INSERT INTO contact(name) VALUES ('B')`);
    const rows = await log();
    expect(rows[0]?.actor).toBe('user:1');
    expect(rows[1]).toMatchObject({ actor: 'system:knx-it', reason: null, trace_id: null });
  });

  it('un rollback no deja filas de log', async () => {
    await expect(
      withAuditContext(db, { actor: 'user:1' }, async (tx) => {
        await tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('A')`);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await log()).toHaveLength(0);
    await db.query(`INSERT INTO contact(name) VALUES ('B')`);
    expect(await verify()).toMatchObject({ ok: true, checked: 1 });
  });

  it('el backfill deja las filas existentes con system:migration y versión 1, sin filas de log', async () => {
    await db.query(`CREATE TABLE deal (id serial PRIMARY KEY, title text)`);
    await db.query(`INSERT INTO deal(title) VALUES ('d1')`);
    await db.query(buildAuditMigrationSql({ tables: [{ name: 'deal' }], includeBase: false }));
    const [row] = await db.query<{
      created_by: string;
      last_changed_by: string;
      aud_version: number;
      checksum: string;
      change_signature: string;
    }>('SELECT * FROM deal');
    expect(row).toMatchObject({
      created_by: 'system:migration',
      last_changed_by: 'system:migration',
      aud_version: 1,
    });
    expect(await log()).toHaveLength(0);
    expect(await verify()).toMatchObject({ ok: true });
    await db.query(`UPDATE deal SET title = 'd2'`);
    const [entry] = await log();
    expect(entry).toMatchObject({ aud_version: 2, prev_signature: row?.change_signature });
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('sync es idempotente y soporta claves compuestas', async () => {
    await db.query(
      `CREATE TABLE membership (tenant_id int, user_id int, role text, PRIMARY KEY (tenant_id, user_id))`,
    );
    const sql = buildAuditMigrationSql({ tables: [{ name: 'membership' }], includeBase: false });
    await db.query(sql);
    await db.query(sql);
    await db.query(`SELECT fn_knx_data_audit_sync()`);
    await db.query(`INSERT INTO membership VALUES (1, 2, 'admin')`);
    const [row] = await log();
    expect(row).toMatchObject({ table_name: 'membership', record_id: '1:2' });
    const [cfg] = await db.query<{ pk_columns: string[] }>(
      `SELECT pk_columns FROM data_audit_table WHERE table_name = 'membership'`,
    );
    expect(cfg?.pk_columns).toEqual(['tenant_id', 'user_id']);
    const triggers = await db.query(
      `SELECT 1 FROM pg_trigger WHERE tgname = 'knx_data_audit' AND tgrelid = 'membership'::regclass`,
    );
    expect(triggers).toHaveLength(1);
    expect(await verify()).toMatchObject({ ok: true });
  });

  it('una tabla inexistente en data_audit_table hace fallar el sync con un mensaje claro', async () => {
    await db.query(`INSERT INTO data_audit_table(table_name) VALUES ('no_existe')`);
    await expect(db.query('SELECT fn_knx_data_audit_sync()')).rejects.toThrow(/no_existe/);
  });

  it('escrituras paralelas en registros distintos no se serializan', async () => {
    const holder = await db.pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT set_config('knx.actor', 'user:lento', true)`);
      await holder.query(`INSERT INTO contact(name) VALUES ('lenta')`);
      // La transacción lenta sigue abierta: con un lock global esta escritura quedaría esperando.
      const started = Date.now();
      await withAuditContext(db, { actor: 'user:rapido' }, (tx) =>
        tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('rapida')`),
      );
      expect(Date.now() - started).toBeLessThan(2000);
      expect(await log()).toHaveLength(1);
      await holder.query('COMMIT');
    } finally {
      holder.release();
    }
    const rows = await log();
    expect(rows.map((r) => r.actor).sort()).toEqual(['user:lento', 'user:rapido']);
    // seq no sigue el orden de commit, y aun así cada cadena por registro verifica.
    expect(await verify()).toEqual({ ok: true, checked: 2 });
  });

  it('escrituras al mismo registro se serializan y la cadena queda íntegra', async () => {
    await db.query(`INSERT INTO contact(name) VALUES ('base')`);
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        withAuditContext(db, { actor: `user:${i}` }, (tx) =>
          tx.$queryRawUnsafe(`UPDATE contact SET name = 'v${i}' WHERE id = 1`),
        ),
      ),
    );
    const rows = await log();
    expect(rows).toHaveLength(11);
    expect(rows.map((r) => r.aud_version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    rows.slice(1).forEach((r, i) => expect(r.prev_row_hash).toBe(rows[i]?.row_hash));
    expect(await verify('contact', '1')).toEqual({ ok: true, checked: 11 });
  });

  it('muchas escrituras paralelas a registros distintos verifican', async () => {
    await Promise.all(
      Array.from({ length: 16 }, (_, i) =>
        withAuditContext(db, { actor: `user:${i}` }, (tx) =>
          tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('c${i}')`),
        ),
      ),
    );
    expect(await log()).toHaveLength(16);
    expect(await verify()).toEqual({ ok: true, checked: 16 });
  });

  it('guarda knx.source y el id de la transacción en cada fila', async () => {
    await withAuditContext(db, { actor: 'user:1', source: 'job' }, (tx) =>
      tx.$queryRawUnsafe(`INSERT INTO contact(name) VALUES ('A')`),
    );
    await db.query(`INSERT INTO contact(name) VALUES ('B')`);
    const rows = await db.query<{ source: string | null; tx_id: string }>(
      'SELECT source, tx_id FROM data_audit_log ORDER BY seq',
    );
    expect(rows.map((r) => r.source)).toEqual(['job', null]);
    expect(Number(rows[0]?.tx_id)).toBeGreaterThan(0);
    expect(rows[0]?.tx_id).not.toBe(rows[1]?.tx_id);
  });

  describe('anclas globales', () => {
    const anchor = async (): Promise<Record<string, unknown> | null> =>
      (
        await db.query<{ a: Record<string, unknown> | null }>(
          'SELECT fn_knx_data_audit_anchor() AS a',
        )
      )[0]!.a;

    it('crean un ancla encadenada, no repiten filas y verify las valida', async () => {
      await db.query(`INSERT INTO contact(name) VALUES ('A'), ('B')`);
      const first = await anchor();
      expect(first).toMatchObject({ rows: 2 });
      expect(await anchor()).toBeNull();
      await db.query(`UPDATE contact SET name = 'Z' WHERE id = 1`);
      const second = await anchor();
      expect(second).toMatchObject({ rows: 1 });
      const anchors = await db.query<{ prev_digest: string; digest: string }>(
        'SELECT * FROM data_audit_anchor ORDER BY id',
      );
      expect(anchors[0]?.prev_digest).toBe('0'.repeat(64));
      expect(anchors[1]?.prev_digest).toBe(anchors[0]?.digest);
      expect(await verify()).toEqual({ ok: true, checked: 3 });
    });

    it('no incluyen filas de transacciones aún abiertas', async () => {
      const holder = await db.pool.connect();
      await holder.query('BEGIN');
      await holder.query(`INSERT INTO contact(name) VALUES ('abierta')`);
      await db.query(`INSERT INTO contact(name) VALUES ('cerrada')`);
      expect(await anchor()).toBeNull();
      await holder.query('COMMIT');
      holder.release();
      expect(await anchor()).toMatchObject({ rows: 2 });
    });

    it('detectan el borrado de filas del log que las cadenas por registro no ven', async () => {
      await db.query(`INSERT INTO contact(name) VALUES ('A')`);
      await db.query(`DELETE FROM contact`);
      await anchor();
      expect(await verify()).toMatchObject({ ok: true });
      await tamper('data_audit_log', `DELETE FROM data_audit_log WHERE operation = 'D'`);
      expect(await verify()).toMatchObject({ ok: false, failure: 'ANCHOR_MISMATCH' });
    });

    it('son append-only y la purga elimina las que cubren filas purgadas', async () => {
      await db.query(`INSERT INTO contact(name) VALUES ('A')`);
      await db.query(`UPDATE contact SET name = 'B'`);
      await anchor();
      await expect(db.query('DELETE FROM data_audit_anchor')).rejects.toMatchObject({
        code: '23001',
      });
      await expect(db.query('TRUNCATE data_audit_anchor')).rejects.toMatchObject({ code: '23001' });
      await db.query(`SELECT fn_knx_data_audit_purge(now() + interval '1 hour')`);
      expect(await db.query('SELECT 1 FROM data_audit_anchor')).toHaveLength(0);
      expect(await verify()).toMatchObject({ ok: true, checked: 1 });
    });
  });

  it('verify exige table y record juntos', async () => {
    await expect(db.query(`SELECT fn_knx_data_audit_verify('contact', NULL)`)).rejects.toThrow(
      /van juntos/,
    );
  });
});
