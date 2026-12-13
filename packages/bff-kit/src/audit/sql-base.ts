// SQL de la auditoría de datos, parte 1: tablas de soporte, funciones auxiliares y guard
// append-only. Es PostgreSQL >= 14 (usa `sha256` y `jsonb`). Todo es idempotente
// (`IF NOT EXISTS` / `CREATE OR REPLACE`) y aditivo: se puede aplicar sobre una versión anterior.

export const SQL_TABLES =
  String.raw`-- ---------------------------------------------------------------- 1) tablas de soporte

CREATE SEQUENCE IF NOT EXISTS "data_audit_log_seq_seq";

-- Log append-only: una fila por INSERT/UPDATE/DELETE de una tabla auditada.
CREATE TABLE IF NOT EXISTS "data_audit_log" (
  "seq"              BIGINT         NOT NULL DEFAULT nextval('data_audit_log_seq_seq'),
  "table_name"       TEXT           NOT NULL,
  "record_id"        TEXT           NOT NULL,
  "operation"        CHAR(1)        NOT NULL,
  "aud_version"      INTEGER,
  "changed_columns"  TEXT[]         NOT NULL,
  "old_data"         JSONB,
  "new_data"         JSONB,
  "checksum"         TEXT,
  "prev_signature"   TEXT,
  "change_signature" TEXT,
  "actor"            TEXT           NOT NULL,
  "reason"           TEXT,
  "trace_id"         TEXT,
  "ip"               TEXT,
  "user_agent"       TEXT,
  "source"           TEXT,
  "at"               TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Transacción que escribió la fila: el relay y el anclaje avanzan por (tx_id, seq) porque seq no
  -- sigue el orden de commit (no hay lock global).
  "tx_id"            BIGINT         NOT NULL DEFAULT (pg_current_xact_id()::TEXT::BIGINT),
  -- Cadena por registro: hash de la fila anterior del mismo registro ('000..0' en la primera).
  "prev_row_hash"    TEXT           NOT NULL,
  "row_hash"         TEXT           NOT NULL,
  CONSTRAINT "data_audit_log_pkey" PRIMARY KEY ("seq"),
  CONSTRAINT "data_audit_log_operation_check" CHECK ("operation" IN ('I', 'U', 'D'))
);
ALTER SEQUENCE "data_audit_log_seq_seq" OWNED BY "data_audit_log"."seq";

CREATE INDEX IF NOT EXISTS "data_audit_log_table_record_seq_idx" ON "data_audit_log" ("table_name", "record_id", "seq");
CREATE INDEX IF NOT EXISTS "data_audit_log_actor_seq_idx" ON "data_audit_log" ("actor", "seq");
CREATE INDEX IF NOT EXISTS "data_audit_log_trace_id_idx" ON "data_audit_log" ("trace_id") WHERE "trace_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "data_audit_log_at_idx" ON "data_audit_log" ("at");
CREATE INDEX IF NOT EXISTS "data_audit_log_tx_id_seq_idx" ON "data_audit_log" ("tx_id", "seq");

-- Opt-in: solo las tablas listadas acá reciben columnas de control y trigger (ver fn_knx_data_audit_sync).
CREATE TABLE IF NOT EXISTS "data_audit_table" (
  "table_name"       TEXT   NOT NULL,
  -- Clave del registro (se completa desde el catálogo si es NULL). Las claves compuestas se unen con ':'.
  "pk_columns"       TEXT[],
  -- Columnas de alta frecuencia: un cambio solo en ellas, sin actor explícito, no genera versión.
  "volatile_columns" TEXT[] NOT NULL DEFAULT '{}',
  CONSTRAINT "data_audit_table_pkey" PRIMARY KEY ("table_name")
);

-- Columnas que NUNCA van a old_data/new_data, además de la convención por nombre
-- (` +
  '`*_hash`, `*_encrypted`, `*secret*`, `password*`, `token*`, `*_password*`, `*_token*`' +
  String.raw`).
CREATE TABLE IF NOT EXISTS "data_audit_redaction" (
  "table_name"  TEXT NOT NULL,
  "column_name" TEXT NOT NULL,
  CONSTRAINT "data_audit_redaction_pkey" PRIMARY KEY ("table_name", "column_name")
);

-- Cursor del relay hacia admin-bff: último (tx_id, seq) entregado por fuente.
CREATE TABLE IF NOT EXISTS "data_audit_relay_cursor" (
  "source"     TEXT           NOT NULL,
  "last_tx_id" BIGINT         NOT NULL DEFAULT 0,
  "last_seq"   BIGINT         NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "data_audit_relay_cursor_pkey" PRIMARY KEY ("source")
);

-- Ancla global periódica (fn_knx_data_audit_anchor): digest encadenado de las filas del log por
-- tramos de transacciones ya cerradas. Detecta borrados de filas que las cadenas por registro no ven.
CREATE TABLE IF NOT EXISTS "data_audit_anchor" (
  "id"          BIGSERIAL      NOT NULL,
  "from_tx"     BIGINT         NOT NULL,
  "to_tx"       BIGINT         NOT NULL,
  "rows"        BIGINT         NOT NULL,
  "prev_digest" TEXT           NOT NULL,
  "digest"      TEXT           NOT NULL,
  "at"          TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "data_audit_anchor_pkey" PRIMARY KEY ("id")
);

-- Outbox de eventos de auditoría: se inserta en la transacción del negocio (o en una propia) y un
-- despachador con FOR UPDATE SKIP LOCKED lo envía a admin-bff. Idempotente por event_id.
CREATE TABLE IF NOT EXISTS "audit_event_outbox" (
  "event_id"        TEXT           NOT NULL,
  "payload"         JSONB          NOT NULL,
  "attempts"        INTEGER        NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_error"      TEXT,
  "dead"            BOOLEAN        NOT NULL DEFAULT false,
  "created_at"      TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_event_outbox_pkey" PRIMARY KEY ("event_id")
);
CREATE INDEX IF NOT EXISTS "audit_event_outbox_due_idx" ON "audit_event_outbox" ("next_attempt_at") WHERE NOT "dead";
`;

export const SQL_HELPERS = String.raw`-- ---------------------------------------------------------------- 2) funciones auxiliares

-- Columnas de control: no cuentan como cambio ni entran en el checksum.
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_control_columns"() RETURNS TEXT[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['created_at', 'created_by', 'last_changed_at', 'last_changed_by', 'changed_reason',
    'aud_version', 'checksum', 'change_signature', 'updated_at']
$$;

-- Hash de la fila del log (cadena por registro): commitea al hash previo del registro y al contenido.
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_row_hash"(
  p_prev TEXT, p_seq BIGINT, p_table TEXT, p_record TEXT, p_op TEXT, p_signature TEXT,
  p_old JSONB, p_new JSONB, p_actor TEXT, p_reason TEXT, p_trace TEXT, p_source TEXT, p_at TIMESTAMPTZ
) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(
    'KDA1|' || p_prev || '|' || p_seq::text || '|' || p_table || '|' || p_record || '|' || p_op
    || '|' || coalesce(p_signature, '') || '|' || coalesce(p_old::text, '') || '|' || coalesce(p_new::text, '')
    || '|' || p_actor || '|' || coalesce(p_reason, '') || '|' || coalesce(p_trace, '') || '|' || coalesce(p_source, '')
    || '|' || (floor(extract(epoch FROM p_at) * 1000))::bigint::text,
    'UTF8')), 'hex')
$$;

-- Firma del registro: encadena con la firma previa (vacía en el alta).
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_signature"(
  p_prev TEXT, p_record TEXT, p_checksum TEXT, p_version INTEGER
) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(
    coalesce(p_prev, '') || '|' || p_record || '|' || p_checksum || '|' || p_version::text, 'UTF8')), 'hex')
$$;

-- Clave del registro según data_audit_table.pk_columns (por defecto, la columna id).
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_record_id"(p_table TEXT, p_row JSONB) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    (SELECT string_agg(p_row->>u.c, ':' ORDER BY u.ord)
       FROM "data_audit_table" t, unnest(coalesce(t.pk_columns, ARRAY['id'])) WITH ORDINALITY AS u(c, ord)
      WHERE t.table_name = p_table),
    p_row->>'id')
$$;

-- sha256 de la fila sin columnas de control ni volátiles.
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_checksum"(p_table TEXT, p_row JSONB) RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(
    ((p_row - fn_knx_data_audit_control_columns())
      - coalesce((SELECT t.volatile_columns FROM "data_audit_table" t WHERE t.table_name = p_table), '{}'::TEXT[])
    )::text, 'UTF8')), 'hex')
$$;

-- Quita del JSON las columnas con secretos o derivados de secretos.
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_redact"(p_table TEXT, p_row JSONB) RETURNS JSONB
LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  FROM jsonb_each(p_row) AS e
  WHERE e.key !~* '(_hash|_encrypted)$'
    AND e.key !~* 'secret'
    AND e.key !~* '(^|_)(password|passwd|token)'
    AND NOT EXISTS (
      SELECT 1 FROM "data_audit_redaction" r WHERE r.table_name = p_table AND r.column_name = e.key
    )
$$;

-- ---------------------------------------------------------------- 3) append-only del log

CREATE OR REPLACE FUNCTION "fn_knx_data_audit_log_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Única excepción: la purga por retención (fn_knx_data_audit_purge) dentro de su transacción.
  IF TG_OP = 'DELETE' AND current_setting('knx.purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'data_audit_log es append-only' USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS "data_audit_log_no_update_delete" ON "data_audit_log";
CREATE TRIGGER "data_audit_log_no_update_delete"
  BEFORE UPDATE OR DELETE ON "data_audit_log"
  FOR EACH ROW EXECUTE FUNCTION "fn_knx_data_audit_log_guard"();
DROP TRIGGER IF EXISTS "data_audit_log_no_truncate" ON "data_audit_log";
CREATE TRIGGER "data_audit_log_no_truncate"
  BEFORE TRUNCATE ON "data_audit_log"
  FOR EACH STATEMENT EXECUTE FUNCTION "fn_knx_data_audit_log_guard"();

DROP TRIGGER IF EXISTS "data_audit_anchor_no_update_delete" ON "data_audit_anchor";
CREATE TRIGGER "data_audit_anchor_no_update_delete"
  BEFORE UPDATE OR DELETE ON "data_audit_anchor"
  FOR EACH ROW EXECUTE FUNCTION "fn_knx_data_audit_log_guard"();
DROP TRIGGER IF EXISTS "data_audit_anchor_no_truncate" ON "data_audit_anchor";
CREATE TRIGGER "data_audit_anchor_no_truncate"
  BEFORE TRUNCATE ON "data_audit_anchor"
  FOR EACH STATEMENT EXECUTE FUNCTION "fn_knx_data_audit_log_guard"();

-- Purga por retención: borra filas anteriores a p_before y devuelve cuántas. Conserva la última
-- versión de cada registro vivo (la fila "cabeza" contra la que verify compara la fila viva) y
-- elimina los anclas que cubren filas purgadas. La primera fila que sobrevive de cada registro y el
-- primer ancla actúan de ancla de sus cadenas.
CREATE OR REPLACE FUNCTION "fn_knx_data_audit_purge"(p_before TIMESTAMPTZ) RETURNS BIGINT
LANGUAGE plpgsql AS $$
DECLARE
  v_n  BIGINT;
  v_tx BIGINT;
BEGIN
  PERFORM set_config('knx.purge', 'on', true);
  WITH d AS (
    DELETE FROM "data_audit_log" l
     WHERE l."at" < p_before
       AND (l.operation = 'D' OR EXISTS (
         SELECT 1 FROM "data_audit_log" n
          WHERE n.table_name = l.table_name AND n.record_id = l.record_id AND n.seq > l.seq))
    RETURNING l.tx_id
  )
  SELECT count(*), max(tx_id) INTO v_n, v_tx FROM d;
  IF v_tx IS NOT NULL THEN
    DELETE FROM "data_audit_anchor" WHERE "from_tx" < v_tx;
  END IF;
  PERFORM set_config('knx.purge', 'off', true);
  RETURN v_n;
END;
$$;
`;
