import { z } from 'zod';

/** Problem Details (RFC 9457). Se admiten extensiones arbitrarias. */
export const problemDetailsSchema = z.looseObject({
  type: z.string().optional(),
  title: z.string(),
  status: z.number().int().min(100).max(599),
  detail: z.string().optional(),
  instance: z.string().optional(),
});

export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** Parsea un cuerpo desconocido; devuelve `null` si no cumple el formato. */
export function parseProblemDetails(body: unknown): ProblemDetails | null {
  const result = problemDetailsSchema.safeParse(body);
  return result.success ? result.data : null;
}

/** Error lanzado por el cliente HTTP ante respuestas no exitosas. */
export class ProblemError extends Error {
  readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails) {
    super(problem.detail ?? problem.title);
    this.name = 'ProblemError';
    this.problem = problem;
  }

  get status(): number {
    return this.problem.status;
  }
}

/** Construye un ProblemDetails a partir de una respuesta fallida (con o sin cuerpo problem+json). */
export async function problemFromResponse(response: Response): Promise<ProblemDetails> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  return (
    parseProblemDetails(body) ?? {
      type: 'about:blank',
      title: response.statusText || 'Error',
      status: response.status,
    }
  );
}
