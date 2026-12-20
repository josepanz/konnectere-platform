// Utilidades de prueba de las pantallas generadas: providers reales y un BFF simulado (MSW) en memoria por recurso.
// Requiere en el MFE: vitest, @testing-library/react, msw (como los MFEs del ecosistema).
import { SessionProvider } from '@konnectere/auth-web';
import { I18nProvider, ThemeProvider } from '@konnectere/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import { http, HttpResponse, type HttpHandler } from 'msw';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { CRUD_MODULE } from '../messages';
import type { FieldSpec, ResourceDescriptor, Row } from './descriptor';

export const API_BASE = `/api/${CRUD_MODULE}/v1`;

let permissions: readonly string[] = [];

/** Permisos de la sesión simulada (`/api/auth/v1/session`). */
export function setSessionPermissions(list: readonly string[]): void {
  permissions = list;
}

export const sessionHandler = http.get('/api/auth/v1/session', () =>
  HttpResponse.json({
    userId: 'u-1',
    provider: 'local',
    authMethod: 'local',
    username: 'ana',
    displayName: 'Ana Prueba',
    roles: [],
    permissions,
    expiresAt: Date.now() + 30 * 60_000,
  }),
);

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

/** Monta `ui` con Theme, I18n, Query, Router y Session reales. */
export function renderCrud(
  ui: ReactElement,
  {
    route = '/',
    path = '*',
    locale = 'es',
  }: { route?: string; path?: string; locale?: string } = {},
): RenderResult {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <ThemeProvider disablePersistence>
      <I18nProvider locale={locale} disablePersistence>
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[route]}>
            <SessionProvider refetchInterval={false}>
              <Routes>
                <Route path={path} element={ui} />
              </Routes>
              <LocationProbe />
            </SessionProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

const pad = (n: number, size: number) => String(n).padStart(size, '0');

function sampleValue(f: FieldSpec, n: number): unknown {
  if (f.enum) return f.enum[n % f.enum.length];
  if (f.type === 'boolean') return n % 2 === 0;
  if (f.type === 'integer') return n;
  if (f.type === 'number') return n * 10 + 0.5;
  if (f.type === 'object') return sampleRecord(f.fields ?? [], n);
  if (f.type === 'array') return f.item?.enum ? [f.item.enum[0]] : [];
  return f.type === 'json' ? null : sampleString(f, n);
}

function sampleString(f: FieldSpec, n: number): string {
  if (f.format === 'uuid') return `00000000-0000-4000-8000-${pad(n, 12)}`;
  if (f.format === 'email') return `user${n}@example.test`;
  if (f.format === 'uri' || f.format === 'url') return `https://example.test/${n}`;
  if (f.format === 'date') return `2026-01-${pad((n % 28) + 1, 2)}`;
  if (f.format === 'date-time') return `2026-01-${pad((n % 28) + 1, 2)}T10:00:00.000Z`;
  return `${f.name} ${n}`;
}

/** Registro de ejemplo determinista a partir de los campos del schema. */
export function sampleRecord(fields: readonly FieldSpec[], n: number): Row {
  return Object.fromEntries(fields.map((f) => [f.name, sampleValue(f, n)]));
}

export interface MockDb {
  rows: Row[];
  /** Requests recibidas (`MÉTODO /path`). */
  calls: string[];
}

function pageStart(d: ResourceDescriptor, url: URL, size: number): number {
  const pg = d.list.pagination;
  const read = (name: string | undefined) => (name ? url.searchParams.get(name) : null);
  if (pg.style === 'page')
    return (Number(read(pg.pageParam) ?? pg.base ?? 1) - (pg.base ?? 1)) * size;
  if (pg.style === 'offset') return Number(read(pg.offsetParam) ?? 0);
  if (pg.style === 'cursor') return Number(read(pg.cursorParam) ?? 0);
  return 0;
}

function listBody(d: ResourceDescriptor, url: URL, rows: Row[]): unknown {
  const pg = d.list.pagination;
  const size =
    Number((pg.sizeParam && url.searchParams.get(pg.sizeParam)) ?? pg.pageSize) || pg.pageSize;
  const start = pageStart(d, url, size);
  const items = pg.style === 'none' ? rows : rows.slice(start, start + size);
  if (d.list.itemsKey === null) return items;
  const body: Row = { [d.list.itemsKey]: items };
  if (d.list.totalKey) body[d.list.totalKey] = rows.length;
  if (d.list.cursorKey)
    body[d.list.cursorKey] = start + size < rows.length ? String(start + size) : null;
  return body;
}

/** Handlers MSW de un recurso sobre una "base" en memoria (contrato del BFF proxy: mismos paths y formas). */
export function mockResource(d: ResourceDescriptor, db: MockDb): HttpHandler[] {
  const base = `${API_BASE}${d.apiPath}`;
  const find = (id: unknown) => db.rows.findIndex((r) => String(r[d.idField]) === String(id));
  const notFound = () =>
    HttpResponse.json(
      { title: 'Not Found', status: 404 },
      { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
    );
  const update = async ({
    request,
    params,
  }: {
    request: Request;
    params: Record<string, unknown>;
  }) => {
    db.calls.push(`${request.method} ${d.apiPath}/${String(params.id)}`);
    const i = find(params.id);
    if (i < 0) return notFound();
    db.rows[i] = { ...db.rows[i], ...((await request.json()) as Row) };
    return HttpResponse.json(db.rows[i]);
  };
  return [
    http.get(base, ({ request }) =>
      HttpResponse.json(listBody(d, new URL(request.url), db.rows) as Row),
    ),
    http.post(base, async ({ request }) => {
      const body = (await request.json()) as Row;
      const created = { ...sampleRecord(d.entity, db.rows.length + 1), ...body };
      db.rows.push(created);
      db.calls.push(`POST ${d.apiPath}`);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.get(`${base}/:id`, ({ params }) => {
      const i = find(params.id);
      return i < 0 ? notFound() : HttpResponse.json(db.rows[i]);
    }),
    http.put(`${base}/:id`, update),
    http.patch(`${base}/:id`, update),
    http.delete(`${base}/:id`, ({ params }) => {
      db.calls.push(`DELETE ${d.apiPath}/${String(params.id)}`);
      const i = find(params.id);
      if (i < 0) return notFound();
      db.rows.splice(i, 1);
      return new HttpResponse(null, { status: 204 });
    }),
  ];
}
