// Tipos estructurales mínimos del cliente de base de datos. Un `PrismaClient` (Prisma 7 con
// `@prisma/adapter-pg`) los cumple sin adaptadores; bff-kit no depende de Prisma.
export interface RawQueryClient {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
}

export interface TransactionalClient<
  Tx extends RawQueryClient = RawQueryClient,
> extends RawQueryClient {
  $transaction<R>(
    fn: (tx: Tx) => Promise<R>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<R>;
}

export const DATA_AUDIT_CLIENT = Symbol('KONNECTERE_DATA_AUDIT_CLIENT');
export const DATA_AUDIT_CONFIG = Symbol('KONNECTERE_DATA_AUDIT_CONFIG');
export const AUDIT_EVENT_SINK = Symbol('KONNECTERE_AUDIT_EVENT_SINK');
export const AUDIT_FETCH = Symbol('KONNECTERE_AUDIT_FETCH');
