import type { Page } from '@playwright/test';

export interface ProblemCollectorOptions {
  /** Mensajes a ignorar (p. ej. el 401 esperado de `GET /session` antes del login, que ya se ignora por defecto). */
  ignore?: RegExp[];
  /** Status HTTP desde el que una respuesta cuenta como problema; default 500. */
  minStatus?: number;
}

const DEFAULT_IGNORE = [/status of 401/];

/**
 * Junta errores de consola, excepciones no capturadas y respuestas 5xx de la página. Devuelve el arreglo (se va
 * llenando): al final del test, `expect(problems).toEqual([])`.
 */
export function collectProblems(page: Page, options: ProblemCollectorOptions = {}): string[] {
  const ignore = [...DEFAULT_IGNORE, ...(options.ignore ?? [])];
  const minStatus = options.minStatus ?? 500;
  const problems: string[] = [];
  const add = (text: string) => {
    if (!ignore.some((re) => re.test(text))) problems.push(text);
  };
  page.on('console', (message) => {
    if (message.type() === 'error') add(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => add(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= minStatus) add(`http ${response.status()}: ${response.url()}`);
  });
  return problems;
}
