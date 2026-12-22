import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import type { Env } from './config.js';

/** Devuelve `true` si atendió el request. */
export type ShellHandler = (req: IncomingMessage, res: ServerResponse) => boolean;

/** Claves de `window.__KNX_ENV__` (las mismas que genera el contenedor nginx del shell). */
export const SHELL_ENV_KEYS = [
  'APP_NAME',
  'DEFAULT_BRAND',
  'BRAND',
  'BRAND_URL',
  'DEFAULT_LOCALE',
  'SUPPORTED_LOCALES',
  'I18N_OVERRIDES_URL',
  'MF_ENABLED',
  'REMOTES_URL',
  'SENTRY_DSN',
  'ENVIRONMENT',
  'OTEL_WEB_ENABLED',
  'COOKIE_PREFIX',
];

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
};
const NO_CACHE = /(?:^\/index\.html$|^\/config\/|\/mf-manifest\.json$|\/sw\.js$)/;
const ORIGIN = /^https?:\/\/[A-Za-z0-9._:-]+$/;

/** Orígenes para la CSP: los `url` de remotes.json + `CSP_EXTRA_ORIGINS` (igual que el contenedor nginx). */
export function cspOrigins(remotesJson: string, extra: string | undefined): string[] {
  const found = new Set<string>();
  try {
    const parsed = JSON.parse(remotesJson) as unknown;
    if (Array.isArray(parsed))
      for (const item of parsed) {
        const url = (item as { url?: unknown } | null)?.url;
        if (typeof url === 'string' && /^https?:\/\//.test(url)) found.add(new URL(url).origin);
      }
  } catch {
    // remotes.json inválido: sin orígenes extra.
  }
  for (const origin of (extra ?? '').split(/\s+/)) if (ORIGIN.test(origin)) found.add(origin);
  return [...found].sort();
}

export function securityHeaders(origins: string[]): Record<string, string> {
  const o = origins.length ? ` ${origins.join(' ')}` : '';
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':
      `default-src 'self'; script-src 'self'${o}; style-src 'self' 'unsafe-inline'${o}; ` +
      `img-src 'self' data: blob: https:; font-src 'self' data:${o}; connect-src 'self'${o}; ` +
      `worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
  };
}

/** `config/env.js` desde las variables `SHELL__*` (sin el prefijo). */
export function renderEnvJs(env: Env): string {
  const values = Object.fromEntries(
    SHELL_ENV_KEYS.filter((k) => env[k] !== undefined && env[k] !== '').map((k) => [k, env[k]]),
  );
  // JSON escapado para <script>: sin `</` ni separadores de línea de JS.
  const json = JSON.stringify(values, null, 2)
    .replaceAll('<', '\\u003c')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
  return `// Generado por el host allinone desde SHELL__*. No editar.\nwindow.__KNX_ENV__ = ${json};\n`;
}

/**
 * Sirve el build estático del shell desde `dir`: assets, `config/env.js` y `config/remotes.json` generados desde
 * `SHELL__*`, fallback SPA a `index.html` y las mismas cabeceras de seguridad que la imagen nginx del shell.
 */
export function createShellHandler(dir: string, env: Env = {}): ShellHandler {
  const root = resolve(dir);
  const index = resolve(root, 'index.html');
  if (!existsSync(index)) throw new Error(`ALLINONE_SERVE_SHELL: no existe ${index}`);
  const remotesFile = resolve(root, 'config', 'remotes.json');
  const remotes =
    env.REMOTES_JSON ?? (existsSync(remotesFile) ? readFileSync(remotesFile, 'utf8') : '[]');
  const envFile = resolve(root, 'config', 'env.js');
  const hasShellEnv = SHELL_ENV_KEYS.some((k) => env[k] !== undefined);
  const envJs = hasShellEnv || !existsSync(envFile) ? renderEnvJs(env) : undefined;
  const headers = securityHeaders(cspOrigins(remotes, env.CSP_EXTRA_ORIGINS));
  // El build es inmutable: se indexa al arrancar y solo se sirve lo indexado. Ningún path del request llega a fs.
  const files = indexFiles(root);
  const indexEntry = files.get('/index.html') as StaticFile;

  const generated: Record<string, { type: string; body: string }> = {
    '/config/remotes.json': { type: TYPES['.json'] as string, body: remotes },
    '/healthz': { type: TYPES['.txt'] as string, body: 'ok' },
  };
  if (envJs !== undefined)
    generated['/config/env.js'] = { type: TYPES['.js'] as string, body: envJs };

  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const head = req.method === 'HEAD';
    const path = safePath(req.url);
    if (path === undefined) return false;
    const fixed = generated[path];
    if (fixed) {
      res.writeHead(200, {
        ...headers,
        'Content-Type': fixed.type,
        'Content-Length': Buffer.byteLength(fixed.body),
        'Cache-Control': NO_STORE,
      });
      res.end(head ? undefined : fixed.body);
      return true;
    }
    const target = files.get(path) ?? (extname(path) === '' ? indexEntry : undefined);
    if (target === undefined) return false;
    res.writeHead(200, {
      ...headers,
      'Content-Type': target.type,
      'Content-Length': target.size,
      'Cache-Control': target.cache,
    });
    if (head) res.end();
    else createReadStream(target.abs).pipe(res);
    return true;
  };
}

const NO_STORE = 'no-cache, no-store, must-revalidate';

/** Ruta decodificada del request, o `undefined` si es inválida (codificación rota, NUL, `\\`). */
function safePath(url: string | undefined): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent((url ?? '/').split('?')[0] ?? '/');
  } catch {
    return undefined;
  }
  return path.includes('\0') || path.includes('\\') ? undefined : path;
}

interface StaticFile {
  abs: string;
  size: number;
  type: string;
  cache: string;
}

/** Recorre `root` (sin seguir symlinks) y arma el mapa `/ruta/relativa` → archivo, con tipo y cache precalculados. */
function indexFiles(root: string): Map<string, StaticFile> {
  const files = new Map<string, StaticFile>();
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const url = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(abs, url);
      else if (entry.isFile()) {
        files.set(url, {
          abs,
          size: statSync(abs).size,
          type: TYPES[extname(entry.name).toLowerCase()] ?? 'application/octet-stream',
          cache: cacheFor(url),
        });
      }
    }
  };
  walk(root, '');
  return files;
}

function cacheFor(rel: string): string {
  if (rel.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const remoteEntry = name.startsWith('remoteEntry') && name.endsWith('.js');
  return remoteEntry || NO_CACHE.test(rel) ? NO_STORE : 'public, max-age=3600';
}
