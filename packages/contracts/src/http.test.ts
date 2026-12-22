import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cookiePrefix,
  createFetchHttpClient,
  csrfCookieName,
  csrfCookieNames,
  readCsrfToken,
} from './http.js';
import { ProblemError } from './problem.js';

function setup(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  const client = createFetchHttpClient({
    moduleId: 'crm',
    fetch: fetchMock,
    getCsrfToken: () => 'csrf-1',
    requestId: () => 'req-1',
  });
  return { fetchMock, client };
}

describe('createFetchHttpClient', () => {
  it('requiere moduleId o baseUrl', () => {
    expect(() => createFetchHttpClient({})).toThrow();
  });
  it('GET arma url con query, request-id y sin CSRF', async () => {
    const { fetchMock, client } = setup(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const data = await client.get<{ ok: boolean }>('/contacts', {
      query: { page: 2, q: undefined },
    });
    expect(data).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/crm/v1/contacts?page=2');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['X-Request-Id']).toBe('req-1');
    expect(headers['X-CSRF-Token']).toBeUndefined();
    expect((init as RequestInit).credentials).toBe('include');
  });
  it('POST inyecta CSRF y serializa JSON', async () => {
    const { fetchMock, client } = setup(new Response('{"id":1}', { status: 201 }));
    await client.post('/contacts', { name: 'Ana' });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
    expect(init.body).toBe('{"name":"Ana"}');
  });
  it('204 devuelve undefined', async () => {
    const { client } = setup(new Response(null, { status: 204 }));
    await expect(client.delete('/contacts/1')).resolves.toBeUndefined();
  });
  it('2xx con cuerpo no JSON lanza ProblemError y no SyntaxError', async () => {
    const { client } = setup(new Response('<html>proxy</html>', { status: 200 }));
    const error = await client.get('/x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).status).toBe(502);
  });
  it('error no 2xx lanza ProblemError', async () => {
    const { client } = setup(
      new Response(JSON.stringify({ title: 'Prohibido', status: 403 }), { status: 403 }),
    );
    await expect(client.get('/x')).rejects.toBeInstanceOf(ProblemError);
  });
});

describe('cookie CSRF en runtime', () => {
  const withRuntime = (prefix: unknown, cookie: string) => {
    vi.stubGlobal('__KNX_ENV__', prefix === undefined ? undefined : { COOKIE_PREFIX: prefix });
    vi.stubGlobal('document', { cookie });
  };
  afterEach(() => vi.unstubAllGlobals());

  it('sin config usa knx y lee knx_csrf', () => {
    withRuntime(undefined, 'a=1; knx_csrf=tok%3D1');
    expect(cookiePrefix()).toBe('knx');
    expect(csrfCookieNames()).toEqual(['__Host-knx_csrf', 'knx_csrf']);
    expect(csrfCookieName()).toBe('knx_csrf');
    expect(readCsrfToken()).toBe('tok=1');
  });
  it('COOKIE_PREFIX del shell (window.__KNX_ENV__) cambia el nombre', () => {
    withRuntime('acme', 'knx_csrf=viejo; acme_csrf=nuevo');
    expect(cookiePrefix()).toBe('acme');
    expect(readCsrfToken()).toBe('nuevo');
  });
  it('prefiere __Host-<prefix>_csrf y cae a <prefix>_csrf', () => {
    withRuntime('acme', 'acme_csrf=plano;__Host-acme_csrf=host');
    expect(csrfCookieName()).toBe('__Host-acme_csrf');
    expect(readCsrfToken()).toBe('host');
  });
  it('un prefijo inválido cae a knx; sin cookie o sin document devuelve undefined', () => {
    withRuntime('Mal Prefijo', 'knx_csrf=x');
    expect(cookiePrefix()).toBe('knx');
    withRuntime('acme', 'otra=1');
    expect(readCsrfToken()).toBeUndefined();
    vi.unstubAllGlobals();
    expect(readCsrfToken()).toBeUndefined();
  });
  it('el cliente usa readCsrfToken por defecto', async () => {
    withRuntime('acme', 'acme_csrf=c1');
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await createFetchHttpClient({ moduleId: 'crm', fetch: fetchMock }).post('/x', {});
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('c1');
  });
});
