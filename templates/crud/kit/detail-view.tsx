import { usePermission } from '@konnectere/auth-web';
import { Button, Card, CardContent, PageHeader, useI18n } from '@konnectere/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import type { ResourceClient } from './client';
import { DeleteConfirm } from './delete-confirm';
import type { FieldSpec, ResolvedResource, Row } from './descriptor';
import { formatValue } from './format';
import { useCrudT } from './i18n';
import { crudKey } from './list';
import { LoadError, Loading } from './states';

interface DetailPageProps<T> {
  resource: ResolvedResource<T>;
  client: ResourceClient<T>;
}

function Fields({
  resource,
  fields,
  record,
  prefix = '',
}: {
  resource: ResolvedResource<unknown>;
  fields: readonly FieldSpec[];
  record: Row;
  prefix?: string;
}) {
  const t = useCrudT();
  const { locale } = useI18n();
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
      {fields.map((f) => {
        const path = `${prefix}${f.name}`;
        const value = record[f.name];
        return (
          <div
            key={path}
            className={f.type === 'object' || f.type === 'json' ? 'sm:col-span-2' : undefined}
          >
            <dt className="text-sm text-muted-foreground">{t(`${resource.id}.fields.${path}`)}</dt>
            <dd className="mt-1 break-words text-sm">
              {f.type === 'object' && value && typeof value === 'object' ? (
                <Fields
                  resource={resource}
                  fields={f.fields ?? []}
                  record={value as Row}
                  prefix={`${path}.`}
                />
              ) : (
                formatValue(f, value, { resource: resource.id, t, locale })
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Detalle de un registro (`/<recurso>/:id`) con editar y borrar según permisos. */
export function ResourceDetailPage<T>({ resource, client }: DetailPageProps<T>) {
  const t = useCrudT();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const canUpdate =
    usePermission(resource.permissions.update ?? resource.permissions.read) &&
    resource.operations.update !== false;
  const canDelete =
    usePermission(resource.permissions.delete ?? resource.permissions.read) &&
    resource.operations.delete;
  const query = useQuery({
    queryKey: crudKey(resource, 'item', id),
    queryFn: () => client.get(id),
  });
  if (query.isPending) return <Loading />;
  if (query.isError) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  const record = query.data as Row;
  const name = String(record[resource.titleField] ?? id);
  const Footer = resource.overrides.detailFooter;
  return (
    <section className="flex flex-col gap-4 p-6">
      <PageHeader
        title={name}
        breadcrumbs={[
          { label: t(`${resource.id}.title`), href: resource.routePath },
          { label: name },
        ]}
        actions={
          <>
            {canUpdate ? (
              <Button
                variant="outline"
                onClick={() =>
                  void navigate(`${resource.routePath}/${encodeURIComponent(id)}/edit`)
                }
              >
                {t('crud.edit')}
              </Button>
            ) : null}
            {canDelete ? (
              <Button variant="destructive" onClick={() => setConfirming(true)}>
                {t('crud.delete')}
              </Button>
            ) : null}
          </>
        }
      />
      <Card>
        <CardContent className="pt-6">
          <Fields
            resource={resource as ResolvedResource<unknown>}
            fields={resource.entity}
            record={record}
          />
        </CardContent>
      </Card>
      {Footer ? <Footer record={query.data} /> : null}
      <DeleteConfirm
        name={confirming ? name : undefined}
        onClose={() => setConfirming(false)}
        onDelete={async () => {
          await client.remove(id);
          await queryClient.invalidateQueries({ queryKey: crudKey(resource) });
          void navigate(resource.routePath);
        }}
      />
    </section>
  );
}
