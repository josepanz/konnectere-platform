import { useDebounce } from '@konnectere/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { PaginationState, SortingState, Updater } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import type { ResolvedResource, Row } from './descriptor';
import type { ListParams, Page, ResourceClient } from './client';

export const crudKey = (d: { module: string; id: string }, ...parts: unknown[]) =>
  ['knx-crud', d.module, d.id, ...parts] as const;

interface PagerState {
  key: string;
  index: number;
  cursors: (string | undefined)[];
}

const fresh = (key: string): PagerState => ({ key, index: 0, cursors: [undefined] });

function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a ?? '').localeCompare(String(b ?? ''));
}

/** Paginación en el navegador cuando el upstream devuelve todo (`pagination.style: none`). */
function localPage<T>(all: T[], params: ListParams, d: ResolvedResource<T>): Page<T> {
  const search = params.search?.toLowerCase();
  let rows = all.filter((row) =>
    Object.entries(params.filters).every(
      ([k, v]) => v === undefined || String((row as Row)[k]) === v,
    ),
  );
  if (search) {
    rows = rows.filter((row) =>
      d.columns.some((c) =>
        String((row as Row)[c] ?? '')
          .toLowerCase()
          .includes(search),
      ),
    );
  }
  if (params.sort) {
    const { id, desc } = params.sort;
    rows = [...rows].sort((a, b) => compare((a as Row)[id], (b as Row)[id]) * (desc ? -1 : 1));
  }
  const start = params.pageIndex * params.pageSize;
  return { items: rows.slice(start, start + params.pageSize), total: rows.length };
}

function rowCountOf(page: Page<unknown> | undefined, index: number, size: number): number {
  if (page?.total !== undefined) return page.total;
  const hasNext = page?.nextCursor !== undefined ? Boolean(page.nextCursor) : Boolean(page?.full);
  return (index + (hasNext ? 2 : 1)) * size;
}

/** Listado del recurso para el `DataTable` en modo servidor: búsqueda, filtros, orden y paginación (page/offset/cursor/none). */
export function useResourceList<T>(d: ResolvedResource<T>, client: ResourceClient<T>) {
  const pageSize = d.list.pagination.pageSize;
  const local = d.list.pagination.style === 'none';
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Record<string, string | undefined>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const debounced = useDebounce(search, 300);
  const first = sorting[0];
  const sort = first ? { id: first.id, desc: first.desc } : undefined;
  const key = JSON.stringify([debounced, filters, sort]);
  const [pager, setPager] = useState<PagerState>(fresh(key));
  const current = pager.key === key ? pager : fresh(key);
  const params: ListParams = {
    pageIndex: current.index,
    pageSize,
    cursor: current.cursors[current.index],
    search: debounced || undefined,
    sort,
    filters,
  };
  const query = useQuery({
    queryKey: crudKey(d, 'list', local ? 'all' : params),
    queryFn: () =>
      local
        ? client.list({ pageIndex: 0, pageSize: Number.MAX_SAFE_INTEGER, filters: {} })
        : client.list(params),
    placeholderData: keepPreviousData,
  });
  const page = useMemo(
    () => (local && query.data ? localPage(query.data.items, params, d) : query.data),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [query.data, local, key, current.index],
  );
  const pagination: PaginationState = { pageIndex: current.index, pageSize };
  const onPaginationChange = (updater: Updater<PaginationState>) => {
    const next = typeof updater === 'function' ? updater(pagination) : updater;
    setPager(() => {
      if (next.pageIndex <= current.index)
        return { ...current, index: Math.max(0, next.pageIndex) };
      const cursors = [...current.cursors];
      if (d.list.pagination.style === 'cursor') {
        if (!page?.nextCursor) return current;
        cursors[current.index + 1] = page.nextCursor;
      }
      return { key, index: current.index + 1, cursors };
    });
  };
  return {
    query,
    rows: page?.items ?? [],
    rowCount: rowCountOf(page, current.index, pageSize),
    pagination,
    onPaginationChange,
    sorting,
    setSorting,
    search,
    setSearch,
    filters,
    setFilter: (name: string, value: string | undefined) =>
      setFilters((prev) => ({ ...prev, [name]: value })),
  };
}

export type ResourceList<T> = ReturnType<typeof useResourceList<T>>;
