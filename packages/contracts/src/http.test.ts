import { describe, expect, it, vi } from 'vitest';
import { createFetchHttpClient } from './http.js';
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
