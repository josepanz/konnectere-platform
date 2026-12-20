import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ResourceDetailPage } from '../_kit/detail-view';
import { ResourceFormPage } from '../_kit/form-view';
import { crudText } from '../_kit/i18n';
import { ResourceListPage } from '../_kit/list-view';
import { renderCrud, sessionHandler, setSessionPermissions } from '../_kit/testing';
import { __res__Db, __res__Handlers, reset__Res__ } from './mocks';
import { __res__Client as client, __res__Resource as resource } from './resource';

const server = setupServer(sessionHandler, ...__res__Handlers);
const ALL = Object.values(resource.permissions);
const ops = resource.operations;
const text = (key: string) => crudText(key, 'es');
const nameOf = (i: number) => String(__res__Db.rows[i]?.[resource.titleField]);
const idOf = (i: number) => String(__res__Db.rows[i]?.[resource.idField]);
/** Espera a que la tabla muestre datos (no las filas de carga). */
async function rowsLoaded(): Promise<void> {
  if (resource.columns.includes(resource.titleField))
    await waitFor(() => expect(screen.getByText(nameOf(0))).toBeInTheDocument());
  else await waitFor(() => expect(screen.getAllByRole('row').length).toBeGreaterThan(3));
}

const hasRequired = resource.createFields.some((f) => f.required && f.type !== 'boolean');

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
beforeEach(() => {
  reset__Res__();
  setSessionPermissions(ALL);
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('__file__ (generado por knx:crud)', () => {
  it.runIf(ops.list)('lista los registros', async () => {
    renderCrud(<ResourceListPage resource={resource} client={client} />);
    await rowsLoaded();
    expect(screen.getAllByRole('row').length).toBeGreaterThan(3);
  });

  it.runIf(ops.list)('sin permisos de escritura oculta crear, editar y borrar', async () => {
    setSessionPermissions([resource.permissions.read]);
    renderCrud(<ResourceListPage resource={resource} client={client} />);
    await rowsLoaded();
    expect(
      screen.queryByRole('button', { name: text(`${resource.id}.new`) }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: new RegExp(`^${text('crud.delete')} `) }),
    ).not.toBeInTheDocument();
  });

  it.runIf(ops.create && hasRequired)('valida los campos requeridos al crear', async () => {
    renderCrud(<ResourceFormPage resource={resource} client={client} mode="create" />);
    await userEvent.click(await screen.findByRole('button', { name: text('crud.save') }));
    expect((await screen.findAllByText(text('crud.validation.required'))).length).toBeGreaterThan(
      0,
    );
    expect(__res__Db.calls).toEqual([]);
  });

  it.runIf(ops.get)('muestra el detalle', async () => {
    renderCrud(<ResourceDetailPage resource={resource} client={client} />, {
      route: `${resource.routePath}/${encodeURIComponent(idOf(0))}`,
      path: `${resource.routePath}/:id`,
    });
    expect(await screen.findByRole('heading', { level: 1, name: nameOf(0) })).toBeInTheDocument();
  });

  it.runIf(ops.get && ops.delete)('borra con confirmación', async () => {
    const id = idOf(0);
    renderCrud(<ResourceDetailPage resource={resource} client={client} />, {
      route: `${resource.routePath}/${encodeURIComponent(id)}`,
      path: `${resource.routePath}/:id`,
    });
    await userEvent.click(await screen.findByRole('button', { name: text('crud.delete') }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: text('crud.delete') }));
    await waitFor(() => expect(__res__Db.calls).toContain(`DELETE ${resource.apiPath}/${id}`));
  });
});
