import { mockResource, sampleRecord, type MockDb } from '../_kit/testing';
import { __res__Resource } from './resource';

/** Base en memoria del BFF simulado de __file__ (tests y desarrollo local con MSW). */
export const __res__Db: MockDb = { rows: [], calls: [] };

export function reset__Res__(count = 3): void {
  __res__Db.rows = Array.from({ length: count }, (_, i) =>
    sampleRecord(__res__Resource.entity, i + 1),
  );
  __res__Db.calls = [];
}

export const __res__Handlers = mockResource(__res__Resource, __res__Db);
