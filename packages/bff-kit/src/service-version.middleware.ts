import { readFileSync } from 'node:fs';
import type { RequestLike, ResponseLike } from './types.js';

export const SERVICE_VERSION_HEADER = 'X-Service-Version';

/** Lee `version` de un package.json (ruta o URL). Devuelve `unknown` si no se puede leer. */
export function readPackageVersion(packageJson: string | URL): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(packageJson, 'utf8'));
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed) {
      const { version } = parsed;
      if (typeof version === 'string' && version.length > 0) return version;
    }
  } catch {
    // sin package.json legible: se informa `unknown`
  }
  return 'unknown';
}

/**
 * Middleware opcional que agrega `X-Service-Version` a cada respuesta.
 * Uso: `app.use(serviceVersionMiddleware(readPackageVersion(new URL('../package.json', import.meta.url))))`.
 */
export function serviceVersionMiddleware(
  version: string,
): (request: RequestLike, response: ResponseLike, next: () => void) => void {
  return (_request, response, next) => {
    if (response.setHeader) response.setHeader(SERVICE_VERSION_HEADER, version);
    else response.header?.(SERVICE_VERSION_HEADER, version);
    next();
  };
}
