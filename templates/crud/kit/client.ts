import type { ResourceDescriptor, Row } from './descriptor';
import { crudHttp } from './http';

type Query = Record<string, string | number | boolean | undefined>;

export interface ListParams {
  pageIndex: number;
  pageSize: number;
  cursor?: string | undefined;
  search?: string | undefined;
  sort?: { id: string; desc: boolean } | undefined;
  filters: Record<string, string | undefined>;
}

/** Página normalizada: con `total` si el upstream lo informa, con `nextCursor` si pagina por cursor. */
export interface Page<T> {
  items: T[];
  total?: number;
  nextCursor?: string | null;
  /** La página vino llena: probablemente hay otra (paginación sin total). */
  full?: boolean;
}

function pagingQuery(d: ResourceDescriptor, p: ListParams): Query {
  const { pagination: pg } = d.list;
  const size = pg.sizeParam ? { [pg.sizeParam]: p.pageSize } : {};
  if (pg.style === 'page' && pg.pageParam)
    return { [pg.pageParam]: p.pageIndex + (pg.base ?? 1), ...size };
  if (pg.style === 'offset' && pg.offsetParam)
    return { [pg.offsetParam]: p.pageIndex * p.pageSize, ...size };
  if (pg.style === 'cursor' && pg.cursorParam) return { [pg.cursorParam]: p.cursor, ...size };
  return {};
}

function sortQuery(d: ResourceDescriptor, p: ListParams): Query {
  const spec = d.list.sort;
  if (!spec || !p.sort) return {};
  const { id, desc } = p.sort;
  if (spec.style === 'pair' && spec.dirParam)
    return { [spec.param]: id, [spec.dirParam]: desc ? 'desc' : 'asc' };
  if (spec.style === 'comma') return { [spec.param]: `${id},${desc ? 'desc' : 'asc'}` };
  return { [spec.param]: `${desc ? '-' : ''}${id}` };
}

/** Query del listado según el estilo de paginación, orden, búsqueda y filtros que declara el OpenAPI. */
export function listQuery(d: ResourceDescriptor, p: ListParams): Query {
  const query: Query = { ...pagingQuery(d, p), ...sortQuery(d, p) };
  if (d.list.searchParam && p.search) query[d.list.searchParam] = p.search;
  for (const [key, value] of Object.entries(p.filters)) if (value !== undefined) query[key] = value;
  return query;
}

/** Respuesta del listado → página normalizada. */
export function toPage<T>(d: ResourceDescriptor, raw: unknown, pageSize: number): Page<T> {
  const body = (raw ?? {}) as Row;
  const items = (d.list.itemsKey ? body[d.list.itemsKey] : raw) as T[] | undefined;
  const list = Array.isArray(items) ? items : [];
  const page: Page<T> = { items: list, full: list.length >= pageSize };
  const total = d.list.totalKey ? body[d.list.totalKey] : undefined;
  if (typeof total === 'number') page.total = total;
  if (d.list.cursorKey) {
    const next = body[d.list.cursorKey];
    page.nextCursor = typeof next === 'string' && next !== '' ? next : null;
  }
  return page;
}

const itemPath = (d: ResourceDescriptor, id: string) => `${d.apiPath}/${encodeURIComponent(id)}`;

/** Cliente tipado de un recurso sobre el BFF del módulo. */
export function resourceClient<T>(d: ResourceDescriptor) {
  return {
    async list(params: ListParams): Promise<Page<T>> {
      const raw = await crudHttp().get<unknown>(d.apiPath, { query: listQuery(d, params) });
      return toPage<T>(d, raw, params.pageSize);
    },
    get: (id: string) => crudHttp().get<T>(itemPath(d, id)),
    create: (body: Row) => crudHttp().post<T>(d.apiPath, body),
    update: (id: string, body: Row) =>
      d.operations.update === 'PUT'
        ? crudHttp().put<T>(itemPath(d, id), body)
        : crudHttp().patch<T>(itemPath(d, id), body),
    remove: async (id: string): Promise<void> => {
      await crudHttp().delete(itemPath(d, id));
    },
  };
}

export type ResourceClient<T> = ReturnType<typeof resourceClient<T>>;
