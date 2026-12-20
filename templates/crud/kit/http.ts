import { createFetchHttpClient, type HttpClient } from '@konnectere/contracts';
import { CRUD_MODULE } from '../messages';

let client: HttpClient | undefined;

/** Cliente HTTP de las pantallas generadas: el del shell si apunta al BFF del módulo, si no uno propio (`/api/<module>/v1`). */
export function setCrudHttp(http: HttpClient | undefined): void {
  client = http && http.baseUrl.replace(/\/$/, '') === `/api/${CRUD_MODULE}/v1` ? http : undefined;
}

export function crudHttp(): HttpClient {
  client ??= createFetchHttpClient({ moduleId: CRUD_MODULE });
  return client;
}
