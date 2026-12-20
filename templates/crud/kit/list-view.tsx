import { usePermission } from '@konnectere/auth-web';
import {
  Button,
  DataTable,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useI18n,
  type DataTableColumn,
  type TFunction,
} from '@konnectere/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { ResourceClient } from './client';
import { DeleteConfirm } from './delete-confirm';
import type { FieldSpec, ResolvedResource, Row } from './descriptor';
import { formatValue } from './format';
import { useCrudT } from './i18n';
import { crudKey, useResourceList, type ResourceList } from './list';

const ANY = '__any__';

interface ListPageProps<T extends object> {
  resource: ResolvedResource<T>;
  client: ResourceClient<T>;
}

const rowKey = (resource: { idField: string }, row: unknown) =>
  String((row as Row)[resource.idField] ?? '');

function FilterControl({
  f,
  res,
  list,
  t,
}: {
  f: FieldSpec;
  res: string;
  list: ResourceList<unknown>;
  t: TFunction;
}) {
  const label = t(`${res}.filters.${f.name}`);
  const value = list.filters[f.name];
  const options = f.type === 'boolean' ? ['true', 'false'] : f.enum;
  if (!options) {
    return (
      <Input
        aria-label={label}
        placeholder={label}
        className="w-44"
        value={value ?? ''}
        onChange={(e) => list.setFilter(f.name, e.target.value || undefined)}
      />
    );
  }
  const yesNo = (v: string) => t(v === 'true' ? 'crud.yes' : 'crud.no');
  const text = (v: string) => (f.type === 'boolean' ? yesNo(v) : t(`${res}.enums.${f.name}.${v}`));
  return (
    <Select
      value={value ?? ANY}
      onValueChange={(v) => list.setFilter(f.name, v === ANY ? undefined : v)}
    >
      <SelectTrigger aria-label={label} className="w-44">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{`${label}: ${t('crud.all')}`}</SelectItem>
        {options.map((v) => (
          <SelectItem key={v} value={v}>
            {text(v)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useColumns<T extends object>(
  resource: ResolvedResource<T>,
  actions: (row: T) => React.ReactNode,
) {
  const t = useCrudT();
  const { locale } = useI18n();
  const res = resource.id;
  const sortable = (name: string) =>
    Boolean(resource.list.sort) &&
    (resource.list.sort?.fields.length === 0 || resource.list.sort?.fields.includes(name) === true);
  const byName = new Map(resource.entity.map((f) => [f.name, f]));
  const columns: DataTableColumn<T>[] = resource.columns.flatMap((name, index) => {
    const f = byName.get(name);
    if (!f) return [];
    const custom = resource.overrides.cells?.[name];
    const column: DataTableColumn<T> = {
      id: name,
      accessorFn: (row: T) => (row as Row)[name],
      header: t(`${res}.fields.${name}`),
      enableSorting: resource.list.pagination.style === 'none' || sortable(name),
      cell: ({ row }) => {
        if (custom) return custom(row.original);
        const text = formatValue(f, (row.original as Row)[name], { resource: res, t, locale });
        return index === 0 && resource.operations.get ? (
          <Link
            className="font-medium text-primary hover:underline"
            to={`${resource.routePath}/${encodeURIComponent(rowKey(resource, row.original))}`}
          >
            {text}
          </Link>
        ) : (
          text
        );
      },
    };
    return [column];
  });
  columns.push({
    id: 'actions',
    header: () => <span className="sr-only">{t('crud.actions')}</span>,
    cell: ({ row }) => actions(row.original),
  });
  return columns;
}

interface RowActionsProps {
  name: string;
  canUpdate: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

function RowActions({ name, canUpdate, canDelete, onEdit, onDelete }: RowActionsProps) {
  const t = useCrudT();
  return (
    <div className="flex justify-end gap-1">
      {canUpdate ? (
        <Button size="sm" variant="ghost" aria-label={`${t('crud.edit')} ${name}`} onClick={onEdit}>
          {t('crud.edit')}
        </Button>
      ) : null}
      {canDelete ? (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`${t('crud.delete')} ${name}`}
          onClick={onDelete}
        >
          {t('crud.delete')}
        </Button>
      ) : null}
    </div>
  );
}

/** Listado de un recurso: tabla en modo servidor con búsqueda, filtros, orden, paginación y acciones por permiso. */
export function ResourceListPage<T extends object>({ resource, client }: ListPageProps<T>) {
  const t = useCrudT();
  const res = resource.id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const list = useResourceList(resource, client);
  const canCreate =
    usePermission(resource.permissions.create ?? resource.permissions.read) &&
    resource.operations.create;
  const canUpdate =
    usePermission(resource.permissions.update ?? resource.permissions.read) &&
    resource.operations.update !== false;
  const canDelete =
    usePermission(resource.permissions.delete ?? resource.permissions.read) &&
    resource.operations.delete;
  const [target, setTarget] = useState<T | undefined>();
  const name = (row: T) => String((row as Row)[resource.titleField] ?? rowKey(resource, row));
  const href = (row: T) => `${resource.routePath}/${encodeURIComponent(rowKey(resource, row))}`;
  const columns = useColumns(resource, (row) => (
    <RowActions
      name={name(row)}
      canUpdate={canUpdate}
      canDelete={canDelete}
      onEdit={() => void navigate(`${href(row)}/edit`)}
      onDelete={() => setTarget(row)}
    />
  ));
  return (
    <section className="flex flex-col gap-4 p-6">
      <PageHeader
        title={t(`${res}.title`)}
        description={t(`${res}.description`)}
        actions={
          canCreate ? (
            <Button onClick={() => void navigate(`${resource.routePath}/new`)}>
              {t(`${res}.new`)}
            </Button>
          ) : null
        }
      />
      <DataTable<T>
        aria-label={t(`${res}.title`)}
        columns={columns}
        data={list.rows}
        getRowId={(row) => rowKey(resource, row)}
        loading={list.query.isLoading}
        error={list.query.isError ? t('crud.loadError') : undefined}
        onRetry={() => void list.query.refetch()}
        searchable={Boolean(resource.list.searchParam) || resource.list.pagination.style === 'none'}
        searchPlaceholder={t('crud.search')}
        searchValue={list.search}
        onSearchChange={list.setSearch}
        toolbar={resource.list.filters.map((f) => (
          <FilterControl key={f.name} f={f} res={res} list={list as ResourceList<unknown>} t={t} />
        ))}
        emptyTitle={t('crud.emptyTitle')}
        emptyDescription={t('crud.emptyDescription')}
        manualPagination
        manualSorting
        manualFiltering
        rowCount={list.rowCount}
        pagination={list.pagination}
        onPaginationChange={list.onPaginationChange}
        pageSizeOptions={[list.pagination.pageSize]}
        sorting={list.sorting}
        onSortingChange={(u) => list.setSorting(typeof u === 'function' ? u(list.sorting) : u)}
      />
      <DeleteConfirm
        name={target === undefined ? undefined : name(target)}
        onClose={() => setTarget(undefined)}
        onDelete={async () => {
          if (target === undefined) return;
          await client.remove(rowKey(resource, target));
          await queryClient.invalidateQueries({ queryKey: crudKey(resource) });
        }}
      />
    </section>
  );
}
