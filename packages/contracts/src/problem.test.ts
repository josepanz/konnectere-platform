import { describe, expect, it } from 'vitest';
import { parseProblemDetails, problemFromResponse, ProblemError } from './problem.js';

describe('problem details', () => {
  it('parsea problem válido conservando extensiones', () => {
    const problem = parseProblemDetails({ title: 'No autorizado', status: 401, code: 'E_AUTH' });
    expect(problem).toMatchObject({ status: 401, code: 'E_AUTH' });
  });
  it('devuelve null si no cumple', () => {
    expect(parseProblemDetails({ status: 'x' })).toBeNull();
    expect(parseProblemDetails(null)).toBeNull();
  });
  it('problemFromResponse usa el cuerpo o un fallback', async () => {
    const ok = await problemFromResponse(
      new Response(JSON.stringify({ title: 'Conflicto', status: 409 }), { status: 409 }),
    );
    expect(ok.title).toBe('Conflicto');
    const fallback = await problemFromResponse(
      new Response('<html>', { status: 502, statusText: 'Bad Gateway' }),
    );
    expect(fallback).toMatchObject({ status: 502, title: 'Bad Gateway' });
  });
  it('ProblemError expone status y mensaje', () => {
    const error = new ProblemError({ title: 'T', status: 404, detail: 'No existe' });
    expect(error.status).toBe(404);
    expect(error.message).toBe('No existe');
  });
});
