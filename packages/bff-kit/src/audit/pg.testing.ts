// Utilidades de tests de integración: un cliente con la forma de Prisma (`$queryRawUnsafe`,
// `$transaction`) sobre `pg`, y un esquema aislado por test. Se activa con KNX_AUDIT_PG_URL.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { describe, it } from 'vitest';
import type { RawQueryClient, TransactionalClient } from './types.js';

export const PG_URL = process.env.KNX_AUDIT_PG_URL;
/** En CI (`KNX_AUDIT_REQUIRE_PG=true`) la falta de la base es un error, nunca un skip silencioso. */
export const REQUIRE_PG = process.env.KNX_AUDIT_REQUIRE_PG === 'true';

/** `describe` que corre con Postgres, se omite sin él, y falla si CI exige la base y no está. */
export function describePg(name: string, fn: () => void): void {
  if (PG_URL) describe(name, fn);
  else if (REQUIRE_PG) {
    describe(name, () => {
      it('requiere KNX_AUDIT_PG_URL (KNX_AUDIT_REQUIRE_PG=true)', () => {
        throw new Error(
          'KNX_AUDIT_PG_URL no está definida: los tests SQL no pueden omitirse en CI',
        );
      });
    });
  } else describe.skip(name, fn);
}

export interface PgTestClient extends TransactionalClient {
  pool: pg.Pool;
  /** Ejecuta SQL con un cliente dedicado (sin transacción implícita). */
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<T[]>;
}

export function pgTestClient(schema: string, applicationName = 'knx-test'): PgTestClient {
  const pool = new pg.Pool({
    connectionString: PG_URL,
    options: `-c search_path=${schema}`,
    application_name: applicationName,
    max: 8,
  });
  const run = async (c: pg.Pool | pg.PoolClient, sql: string, values: unknown[] = []) =>
    (await c.query(sql, values)).rows;
  return {
    pool,
    query: (sql, values) => run(pool, sql, values) as never,
    $queryRawUnsafe: ((sql: string, ...values: unknown[]) =>
      run(pool, sql, values)) as RawQueryClient['$queryRawUnsafe'],
    async $transaction<R>(fn: (tx: RawQueryClient) => Promise<R>): Promise<R> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({
          $queryRawUnsafe: ((sql: string, ...values: unknown[]) =>
            run(client, sql, values)) as RawQueryClient['$queryRawUnsafe'],
        });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

/** Crea un esquema nuevo y devuelve su nombre y un `drop`. */
export async function createSchema(): Promise<{ schema: string; drop: () => Promise<void> }> {
  const schema = `knx_it_${randomBytes(5).toString('hex')}`;
  const admin = new pg.Client({ connectionString: PG_URL });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  return {
    schema,
    drop: async () => {
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
