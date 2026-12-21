import { zodResolver } from '@hookform/resolvers/zod';
import { Alert, AlertDescription, Button, Form, PageHeader } from '@konnectere/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import type { ResourceClient } from './client';
import type { ResolvedResource, Row } from './descriptor';
import { FormFields } from './field-control';
import { useCrudT } from './i18n';
import { crudKey } from './list';
import { errorMessage, LoadError, Loading } from './states';
import { buildFormSchema, formDefaults, toBody, type FormValues } from './values';

interface FormPageProps<T> {
  resource: ResolvedResource<T>;
  client: ResourceClient<T>;
  mode: 'create' | 'edit';
}

/** Alta o edición de un registro (`/<recurso>/new`, `/<recurso>/:id/edit`). */
export function ResourceFormPage<T>({ resource, client, mode }: FormPageProps<T>) {
  const { id = '' } = useParams();
  const record = useQuery({
    queryKey: crudKey(resource, 'item', id),
    queryFn: () => client.get(id),
    enabled: mode === 'edit',
  });
  if (mode === 'edit' && record.isPending) return <Loading />;
  if (mode === 'edit' && record.isError)
    return <LoadError error={record.error} onRetry={() => void record.refetch()} />;
  return (
    <FormBody
      resource={resource}
      client={client}
      mode={mode}
      id={id}
      record={mode === 'edit' ? (record.data as Row) : undefined}
    />
  );
}

interface BodyProps<T> extends FormPageProps<T> {
  id: string;
  record: Row | undefined;
}

function FormBody<T>({ resource, client, mode, id, record }: BodyProps<T>) {
  const t = useCrudT();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const fields = mode === 'edit' ? resource.updateFields : resource.createFields;
  const form = useForm<FormValues>({
    resolver: zodResolver(buildFormSchema(fields, t) as never) as unknown as Resolver<FormValues>,
    defaultValues: formDefaults(fields, record),
  });
  const [serverError, setServerError] = useState<string | null>(null);
  const detailPath = (key: string) => `${resource.routePath}/${encodeURIComponent(key)}`;

  const submit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const body = toBody(fields, values, mode === 'edit');
      const saved = (
        mode === 'edit' ? await client.update(id, body) : await client.create(body)
      ) as Row | undefined;
      await queryClient.invalidateQueries({ queryKey: crudKey(resource) });
      const key = mode === 'edit' ? id : saved?.[resource.idField];
      const canShow =
        resource.operations.get && (typeof key === 'string' || typeof key === 'number');
      void navigate(canShow ? detailPath(String(key)) : resource.routePath);
    } catch (error) {
      setServerError(errorMessage(error, t));
    }
  });

  const title = t(mode === 'edit' ? `${resource.id}.edit` : `${resource.id}.new`);
  return (
    <section className="flex max-w-2xl flex-col gap-4 p-6">
      <PageHeader title={title} />
      <Form {...form}>
        <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          {serverError ? (
            <Alert variant="destructive">
              <AlertDescription>{serverError}</AlertDescription>
            </Alert>
          ) : null}
          <FormFields resource={resource} fields={fields} control={form.control} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => void navigate(-1)}>
              {t('crud.cancel')}
            </Button>
            <Button type="submit" loading={form.formState.isSubmitting}>
              {t('crud.save')}
            </Button>
          </div>
        </form>
      </Form>
    </section>
  );
}
