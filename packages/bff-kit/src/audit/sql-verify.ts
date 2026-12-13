// SQL de la auditoría de datos, parte 3: verificación de integridad y sincronización de triggers.

export const SQL_VERIFY = String.raw`-- ---------------------------------------------------------------- 5) verificación de integridad

-- Verifica el log y devuelve {ok, checked, brokenAtSeq, failure, table, recordId}.
--   global (p_table y p_record nulos): cadena de hashes y de firmas de cada registro (filas con
--     seq >= p_from), coherencia de las filas vivas con su última firma y cadena de anclas.
--   por registro (p_table y p_record): hash de cada fila, cadena de firmas y fila viva del registro.
-- La primera fila que sobrevive a una purga (por registro) y el primer ancla actúan de ancla:
-- no se les exige eslabón previo.
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_verify"(
  p_table TEXT DEFAULT NULL, p_record TEXT DEFAULT NULL, p_from BIGINT DEFAULT 0
) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_global  BOOLEAN := p_table IS NULL AND p_record IS NULL;
  v_checked BIGINT;
  b_seq     BIGINT;
  b_table   TEXT;
  b_record  TEXT;
  b_failure TEXT;
  v_live    RECORD;
  v_anchor  BIGINT;
  v_t       RECORD;
BEGIN
  IF (p_table IS NULL) <> (p_record IS NULL) THEN
    RAISE EXCEPTION 'p_table y p_record van juntos' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT count(*) INTO v_checked FROM "data_audit_log" l
   WHERE l.seq >= p_from AND (v_global OR (l.table_name = p_table AND l.record_id = p_record));

  WITH scoped AS (
    SELECT l.*,
      lag(l.row_hash) OVER (PARTITION BY l.table_name, l.record_id ORDER BY l.seq) AS exp_prev_hash,
      lag(l.change_signature) OVER (PARTITION BY l.table_name, l.record_id ORDER BY l.seq) AS exp_prev_sig,
      lag(l.aud_version) OVER (PARTITION BY l.table_name, l.record_id ORDER BY l.seq) AS exp_prev_ver
    FROM "data_audit_log" l
    WHERE l.seq >= p_from AND (v_global OR (l.table_name = p_table AND l.record_id = p_record))
  ), checks AS (
    SELECT s.seq, s.table_name, s.record_id,
      CASE
        WHEN s.row_hash <> fn_knx_data_audit_row_hash(s.prev_row_hash, s.seq, s.table_name, s.record_id,
               s.operation, s.change_signature, s.old_data, s.new_data, s.actor, s.reason, s.trace_id, s.source, s.at)
          THEN 'ROW_HASH_MISMATCH'
        WHEN s.exp_prev_hash IS NOT NULL AND s.prev_row_hash <> s.exp_prev_hash
          THEN 'PREV_HASH_MISMATCH'
        WHEN s.change_signature IS DISTINCT FROM fn_knx_data_audit_signature(
               s.prev_signature, s.record_id, s.checksum, s.aud_version)
          THEN 'SIGNATURE_MISMATCH'
        WHEN s.operation <> 'I' AND s.exp_prev_sig IS NOT NULL
               AND s.prev_signature IS DISTINCT FROM s.exp_prev_sig
          THEN 'SIGNATURE_CHAIN_BROKEN'
        WHEN s.operation <> 'I' AND s.exp_prev_ver IS NOT NULL AND s.aud_version <> s.exp_prev_ver + 1
          THEN 'VERSION_GAP'
      END AS failure
    FROM scoped s
  )
  SELECT c.seq, c.table_name, c.record_id, c.failure INTO b_seq, b_table, b_record, b_failure
    FROM checks c WHERE c.failure IS NOT NULL ORDER BY c.seq LIMIT 1;

  -- Filas vivas: la última firma del log debe ser la de la fila y el checksum debe corresponder a sus datos.
  FOR v_t IN SELECT t.table_name FROM "data_audit_table" t
              WHERE (v_global OR t.table_name = p_table) AND to_regclass(format('%I', t.table_name)) IS NOT NULL
  LOOP
    EXECUTE format($q$
      SELECT x.rid AS record_id, last.seq AS seq,
        CASE WHEN last.sig IS NULL THEN 'LIVE_ROW_UNLOGGED' ELSE 'LIVE_ROW_MISMATCH' END AS failure
      FROM (SELECT fn_knx_data_audit_record_id(%1$L, to_jsonb(t)) AS rid, to_jsonb(t) AS j FROM %2$I t) x
      LEFT JOIN LATERAL (
        SELECT l.change_signature AS sig, l.seq FROM "data_audit_log" l
         WHERE l.table_name = %1$L AND l.record_id = x.rid ORDER BY l.seq DESC LIMIT 1) last ON true
      WHERE (%3$L::TEXT IS NULL OR x.rid = %3$L)
        AND (fn_knx_data_audit_checksum(%1$L, x.j) IS DISTINCT FROM x.j->>'checksum'
          OR (last.sig IS NOT NULL AND last.sig IS DISTINCT FROM x.j->>'change_signature')
          OR (last.sig IS NULL AND NOT (coalesce(x.j->>'created_by', '') = 'system:migration' AND coalesce(x.j->>'aud_version', '') = '1')))
      ORDER BY last.seq NULLS FIRST LIMIT 1$q$, v_t.table_name, v_t.table_name, p_record) INTO v_live;
    IF v_live.record_id IS NOT NULL THEN
      IF b_failure IS NULL OR coalesce(v_live.seq, 0) < b_seq THEN
        b_seq := v_live.seq; b_table := v_t.table_name; b_record := v_live.record_id; b_failure := v_live.failure;
      END IF;
      EXIT;
    END IF;
  END LOOP;

  -- Anclas globales: cada digest debe coincidir con el recálculo de su tramo y encadenar con el anterior.
  IF v_global AND b_failure IS NULL THEN
    SELECT a.id INTO v_anchor FROM (
      SELECT x.id, x.digest, x.prev_digest, x.rows,
        lag(x.digest) OVER (ORDER BY x.id) AS exp_prev,
        (SELECT encode(sha256(convert_to('KDA-ANCHOR1|' || x.prev_digest || '|' || x.to_tx::text || '|' || count(*)::text
            || '|' || coalesce(string_agg(l.row_hash, '|' ORDER BY l.tx_id, l.seq), ''), 'UTF8')), 'hex')
           FROM "data_audit_log" l WHERE l.tx_id > x.from_tx AND l.tx_id <= x.to_tx) AS recomputed
      FROM "data_audit_anchor" x) a
     WHERE a.recomputed IS DISTINCT FROM a.digest OR (a.exp_prev IS NOT NULL AND a.prev_digest <> a.exp_prev)
     ORDER BY a.id LIMIT 1;
    IF v_anchor IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'checked', v_checked, 'failure', 'ANCHOR_MISMATCH', 'anchorId', v_anchor);
    END IF;
  END IF;

  IF b_failure IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'checked', v_checked);
  END IF;
  RETURN jsonb_build_object('ok', false, 'checked', v_checked, 'brokenAtSeq', b_seq,
    'failure', b_failure, 'table', b_table, 'recordId', b_record);
END;
$$;

-- Ancla global: resume en un digest encadenado las filas del log de las transacciones ya cerradas
-- desde el último ancla. Pensado para un job periódico (no corre en cada escritura). Devuelve el
-- ancla creada o NULL si no hay filas nuevas.
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_anchor"() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_last   RECORD;
  v_from   BIGINT;
  v_to     BIGINT;
  v_n      BIGINT;
  v_agg    TEXT;
  v_prev   TEXT;
  v_digest TEXT;
  v_xmin   BIGINT := pg_snapshot_xmin(pg_current_snapshot())::TEXT::BIGINT;
  v_id     BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('knx.data_audit_anchor', 0));
  SELECT a.to_tx, a.digest INTO v_last FROM "data_audit_anchor" a ORDER BY a.id DESC LIMIT 1;
  v_from := coalesce(v_last.to_tx, 0);
  v_prev := coalesce(v_last.digest, repeat('0', 64));
  SELECT count(*), max(l.tx_id), coalesce(string_agg(l.row_hash, '|' ORDER BY l.tx_id, l.seq), '')
    INTO v_n, v_to, v_agg
    FROM "data_audit_log" l WHERE l.tx_id > v_from AND l.tx_id < v_xmin;
  IF v_n = 0 THEN RETURN NULL; END IF;
  v_digest := encode(sha256(convert_to('KDA-ANCHOR1|' || v_prev || '|' || v_to::text || '|' || v_n::text || '|' || v_agg, 'UTF8')), 'hex');
  INSERT INTO "data_audit_anchor" ("from_tx", "to_tx", "rows", "prev_digest", "digest")
    VALUES (v_from, v_to, v_n, v_prev, v_digest) RETURNING "id" INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'fromTx', v_from, 'toTx', v_to, 'rows', v_n, 'digest', v_digest);
END;
$$;

-- ---------------------------------------------------------------- 6) sincronización de triggers

-- Idempotente: para cada tabla de data_audit_table agrega las columnas de control, hace el backfill
-- (created_by/last_changed_by = 'system:migration', aud_version = 1, checksum y firma inicial) y
-- (re)crea el trigger. Las migraciones que auditen tablas nuevas terminan con
-- SELECT fn_knx_data_audit_sync();
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_sync"() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r RECORD;
  v_oid OID;
BEGIN
  FOR r IN SELECT t.table_name FROM "data_audit_table" t ORDER BY t.table_name LOOP
    v_oid := to_regclass(format('%I', r.table_name));
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'data_audit_table: la tabla % no existe', r.table_name;
    END IF;

    UPDATE "data_audit_table" t SET "pk_columns" = (
      SELECT array_agg(a.attname::TEXT ORDER BY k.ord)
        FROM pg_index i
        CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
       WHERE i.indrelid = v_oid AND i.indisprimary)
     WHERE t.table_name = r.table_name AND t.pk_columns IS NULL;

    EXECUTE format('ALTER TABLE %I '
      'ADD COLUMN IF NOT EXISTS "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, '
      'ADD COLUMN IF NOT EXISTS "created_by" TEXT, '
      'ADD COLUMN IF NOT EXISTS "last_changed_at" TIMESTAMPTZ(3), '
      'ADD COLUMN IF NOT EXISTS "last_changed_by" TEXT, '
      'ADD COLUMN IF NOT EXISTS "changed_reason" TEXT, '
      'ADD COLUMN IF NOT EXISTS "aud_version" INTEGER NOT NULL DEFAULT 1, '
      'ADD COLUMN IF NOT EXISTS "checksum" TEXT, '
      'ADD COLUMN IF NOT EXISTS "change_signature" TEXT', r.table_name);

    EXECUTE format('DROP TRIGGER IF EXISTS "knx_data_audit" ON %I', r.table_name);

    -- Línea base de las filas sin firma (no genera filas de log: el trigger no existe en este momento).
    EXECUTE format('UPDATE %1$I x SET "created_by" = coalesce(x."created_by", ''system:migration''), '
      '"last_changed_at" = coalesce(x."last_changed_at", x."created_at"), '
      '"last_changed_by" = coalesce(x."last_changed_by", ''system:migration''), '
      '"aud_version" = 1, '
      '"checksum" = fn_knx_data_audit_checksum(%2$L, to_jsonb(x)), '
      '"change_signature" = fn_knx_data_audit_signature('''', '
      'fn_knx_data_audit_record_id(%2$L, to_jsonb(x)), fn_knx_data_audit_checksum(%2$L, to_jsonb(x)), 1) '
      'WHERE x."change_signature" IS NULL', r.table_name, r.table_name);

    EXECUTE format('CREATE TRIGGER "knx_data_audit" BEFORE INSERT OR UPDATE OR DELETE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION fn_knx_data_audit()', r.table_name);
  END LOOP;
END;
$$;
`;
