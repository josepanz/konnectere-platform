// Extensión de Prisma que aplica el contexto de auditoría sin que cada BFF tenga que acordarse:
//   const prisma = auditPrisma(new PrismaClient({ adapter }));
// Cubre: operaciones de modelo de escritura sueltas (se envuelven en una transacción con los
// `set_config` del contexto ambiente), `$transaction` interactivo y `$transaction([...])`.
// No cubre SQL crudo fuera de una transacción (`$executeRaw` suelto): usá `withAuditContext`.
import {
  type AuditContext,
  SET_CONTEXT_SQL,
  applyAuditContext,
  contextParams,
  currentAuditContext,
  currentAuditTransaction,
  runInAuditTransaction,
} from './context.js';
import type { RawQueryClient } from './types.js';

export const WRITE_OPERATIONS: ReadonlySet<string> = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
  'delete',
  'deleteMany',
]);

interface OperationParams {
  operation: string;
  args: unknown;
  query: (args: unknown) => PromiseLike<unknown>;
}

/** Forma mínima de un `PrismaClient` que necesita la extensión (la cumple sin adaptadores). */
export interface AuditablePrisma {
  $queryRawUnsafe(query: string, ...values: never[]): PromiseLike<unknown>;
  $transaction(...args: never[]): unknown;
  $extends(extension: never): unknown;
}

function rawQuery(client: AuditablePrisma, sql: string, values: string[]): PromiseLike<unknown> {
  return (client.$queryRawUnsafe as (q: string, ...v: string[]) => PromiseLike<unknown>).call(
    client,
    sql,
    ...values,
  );
}

type Fn = (...args: unknown[]) => unknown;

function wrapTransaction(base: AuditablePrisma, extended: Record<string, unknown>): Fn {
  const original = (extended.$transaction as Fn).bind(extended);
  return (arg: unknown, options?: unknown): unknown => {
    const ctx: AuditContext | undefined = currentAuditContext();
    if (typeof arg === 'function') {
      // Interactiva: el contexto se fija una vez al abrir y las operaciones internas no anidan.
      return original(async (tx: RawQueryClient) => {
        if (ctx) await applyAuditContext(tx, ctx);
        return runInAuditTransaction(tx, () => (arg as (t: RawQueryClient) => unknown)(tx));
      }, options);
    }
    if (!ctx || !Array.isArray(arg)) return original(arg, options);
    // Por lote: el `set_config` va primero y su resultado se descarta.
    const setter = rawQuery(base, SET_CONTEXT_SQL, contextParams(ctx));
    // Marca la ejecución del lote como transacción auditada para que las operaciones del lote no aniden.
    const marker: RawQueryClient = { $queryRawUnsafe: (() => Promise.resolve([])) as never };
    return runInAuditTransaction(marker, () =>
      (original([setter, ...arg], options) as Promise<unknown[]>).then((results) =>
        results.slice(1),
      ),
    );
  };
}

/**
 * Devuelve el cliente extendido. `prisma.$transaction(fn)` y las escrituras de modelo toman el
 * contexto ambiente (`AsyncLocalStorage` que deja `DataAuditInterceptor`); sin contexto no hacen nada
 * especial y el trigger registra `system:<application_name>`.
 */
export function auditPrisma<C extends AuditablePrisma>(prisma: C): C {
  const extension = {
    name: 'knx-audit',
    query: {
      $allModels: {
        async $allOperations({ operation, args, query }: OperationParams): Promise<unknown> {
          const ctx = currentAuditContext();
          // Fuera de una transacción auditada, una escritura con contexto abre la suya.
          if (!ctx || !WRITE_OPERATIONS.has(operation) || currentAuditTransaction()) {
            return query(args);
          }
          const batch = prisma.$transaction as (ops: PromiseLike<unknown>[]) => Promise<unknown[]>;
          const [, result] = await batch.call(prisma, [
            rawQuery(prisma, SET_CONTEXT_SQL, contextParams(ctx)),
            query(args),
          ]);
          return result;
        },
      },
    },
  };
  const extend = prisma.$extends as (extension: unknown) => unknown;
  const extended = extend.call(prisma, extension) as Record<string, unknown>;
  const transaction = wrapTransaction(prisma, extended);
  return new Proxy(extended, {
    get(target, property): unknown {
      if (property === '$transaction') return transaction;
      return Reflect.get(target, property, target) as unknown;
    },
  }) as unknown as C;
}
