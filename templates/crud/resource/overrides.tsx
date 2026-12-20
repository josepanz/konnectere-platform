// Personalización de __file__. Este archivo es del proyecto: `pnpm knx:crud` lo crea una sola vez y nunca lo pisa.
import type { ResourceOverrides } from '../_kit/descriptor';
import type { __Type__ } from './types';

export const overrides: ResourceOverrides<__Type__> = {
  // columns: ['name', 'createdAt'], // columnas del listado, en orden
  // hiddenFields: ['internalNote'], // fuera del formulario y del detalle
  // messages: { es: { '__file__.fields.name': 'Nombre' } }, // textos que pisan el catálogo generado
  // cells: { status: (row) => <Badge>{row.status}</Badge> }, // celdas propias
  // fields: { color: ColorPicker }, // controles propios (props: CustomFieldProps)
  // detailFooter: ({ record }) => <History id={record.id} />, // contenido extra en el detalle
};
