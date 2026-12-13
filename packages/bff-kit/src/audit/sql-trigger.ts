// SQL de la auditoría de datos, parte 2: la función de trigger BEFORE INSERT/UPDATE/DELETE.

export const SQL_TRIGGER = String.raw`-- ---------------------------------------------------------------- 4) función de auditoría

CREATE OR REPLACE FUNCTION "fn_knx_data_audit"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  c_control   CONSTANT TEXT[] := fn_knx_data_audit_control_columns();
  v_cfg       RECORD;
  v_volatile  TEXT[];
  v_pk        TEXT[];
  v_actor     TEXT := nullif(current_setting('knx.actor', true), '');
  v_explicit  BOOLEAN;
  v_reason    TEXT := nullif(current_setting('knx.reason', true), '');
  v_old       JSONB;
  v_new       JSONB;
  v_row       JSONB;
  v_record    TEXT;
  v_changed   TEXT[];
  v_version   INTEGER;
  v_checksum  TEXT;
  v_prev_sig  TEXT;
  v_sig       TEXT;
  v_seq       BIGINT;
  v_prev_hash TEXT;
  v_old_data  JSONB;
  v_new_data  JSONB;
  v_trace     TEXT := nullif(current_setting('knx.trace_id', true), '');
  v_source    TEXT := nullif(current_setting('knx.source', true), '');
  v_now       TIMESTAMPTZ := date_trunc('milliseconds', clock_timestamp());
BEGIN
  SELECT t.pk_columns, t.volatile_columns INTO v_cfg FROM "data_audit_table" t WHERE t.table_name = TG_TABLE_NAME;
  v_pk := coalesce(v_cfg.pk_columns, ARRAY['id']);
  v_volatile := coalesce(v_cfg.volatile_columns, '{}'::TEXT[]);
  v_explicit := v_actor IS NOT NULL;
  IF v_actor IS NULL THEN
    v_actor := 'system:' || coalesce(nullif(current_setting('application_name', true), ''), 'unknown');
  END IF;
  IF TG_OP <> 'INSERT' THEN v_old := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_new := to_jsonb(NEW); END IF;
  v_row := coalesce(v_new, v_old);
  v_record := fn_knx_data_audit_record_id(TG_TABLE_NAME, v_row);

  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::TEXT[]) INTO v_changed
    FROM jsonb_object_keys(v_new) AS k
    WHERE k <> ALL (c_control) AND (v_new->k) IS DISTINCT FROM (v_old->k);
    -- Sin cambios reales (o solo ruido volátil sin actor): no hay versión nueva ni fila de log.
    IF cardinality(v_changed) = 0 OR (NOT v_explicit AND v_changed <@ v_volatile) THEN
      NEW := jsonb_populate_record(NEW, jsonb_build_object(
        'created_at', v_old->'created_at', 'created_by', v_old->'created_by',
        'last_changed_at', v_old->'last_changed_at', 'last_changed_by', v_old->'last_changed_by',
        'changed_reason', v_old->'changed_reason', 'aud_version', v_old->'aud_version',
        'checksum', v_old->'checksum', 'change_signature', v_old->'change_signature'));
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::TEXT[]) INTO v_changed
    FROM jsonb_object_keys(v_new) AS k WHERE k <> ALL (c_control);
  ELSE
    SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::TEXT[]) INTO v_changed
    FROM jsonb_object_keys(v_old) AS k WHERE k <> ALL (c_control);
  END IF;

  v_prev_sig := CASE WHEN TG_OP = 'INSERT' THEN '' ELSE coalesce(v_old->>'change_signature', '') END;
  v_version := CASE WHEN TG_OP = 'INSERT' THEN 1 ELSE coalesce((v_old->>'aud_version')::INTEGER, 0) + 1 END;
  v_checksum := fn_knx_data_audit_checksum(TG_TABLE_NAME, v_row);
  v_sig := fn_knx_data_audit_signature(v_prev_sig, v_record, v_checksum, v_version);
  IF TG_OP <> 'DELETE' THEN
    NEW := jsonb_populate_record(NEW, jsonb_build_object(
      'created_at', CASE WHEN TG_OP = 'INSERT' THEN coalesce(v_new->'created_at', to_jsonb(v_now)) ELSE v_old->'created_at' END,
      'created_by', CASE WHEN TG_OP = 'INSERT' THEN v_actor ELSE v_old->>'created_by' END,
      'last_changed_at', v_now, 'last_changed_by', v_actor, 'changed_reason', v_reason,
      'aud_version', v_version, 'checksum', v_checksum, 'change_signature', v_sig));
  END IF;

  -- UPDATE: solo las columnas cambiadas y la clave. INSERT/DELETE: la fila completa. Siempre redactado.
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(e.key, e.value) INTO v_old_data FROM jsonb_each(v_old) e
      WHERE e.key = ANY (v_changed) OR e.key = ANY (v_pk);
    SELECT jsonb_object_agg(e.key, e.value) INTO v_new_data FROM jsonb_each(v_new) e
      WHERE e.key = ANY (v_changed) OR e.key = ANY (v_pk);
    v_old_data := fn_knx_data_audit_redact(TG_TABLE_NAME, v_old_data);
    v_new_data := fn_knx_data_audit_redact(TG_TABLE_NAME, v_new_data);
  ELSE
    v_old_data := CASE WHEN v_old IS NULL THEN NULL
      ELSE fn_knx_data_audit_redact(TG_TABLE_NAME, v_old - c_control) END;
    v_new_data := CASE WHEN v_new IS NULL THEN NULL
      ELSE fn_knx_data_audit_redact(TG_TABLE_NAME, v_new - c_control) END;
  END IF;

  -- Cadena por registro: lock solo de este registro hasta el commit (los registros distintos no se
  -- serializan). UPDATE/DELETE ya tienen la fila bloqueada; el lock cubre el INSERT y el
  -- DELETE + INSERT de una misma clave. seq sale de la secuencia y no sigue el orden de commit.
  PERFORM pg_advisory_xact_lock(hashtextextended('knx.data_audit:' || TG_TABLE_NAME || ':' || v_record, 0));
  SELECT l.row_hash INTO v_prev_hash FROM "data_audit_log" l
   WHERE l.table_name = TG_TABLE_NAME AND l.record_id = v_record ORDER BY l.seq DESC LIMIT 1;
  v_prev_hash := coalesce(v_prev_hash, repeat('0', 64));
  v_seq := nextval('data_audit_log_seq_seq');

  INSERT INTO "data_audit_log" (
    "seq", "table_name", "record_id", "operation", "aud_version", "changed_columns", "old_data", "new_data",
    "checksum", "prev_signature", "change_signature", "actor", "reason", "trace_id", "ip", "user_agent",
    "source", "at", "prev_row_hash", "row_hash")
  VALUES (
    v_seq, TG_TABLE_NAME, v_record, substr(TG_OP, 1, 1), v_version, v_changed, v_old_data, v_new_data,
    v_checksum, v_prev_sig, v_sig, v_actor, v_reason, v_trace,
    nullif(current_setting('knx.ip', true), ''),
    nullif(current_setting('knx.user_agent', true), ''),
    v_source, v_now, v_prev_hash,
    fn_knx_data_audit_row_hash(v_prev_hash, v_seq, TG_TABLE_NAME, v_record, substr(TG_OP, 1, 1),
      v_sig, v_old_data, v_new_data, v_actor, v_reason, v_trace, v_source, v_now));

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
`;
