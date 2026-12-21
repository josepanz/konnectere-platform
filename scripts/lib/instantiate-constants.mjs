// Constantes del instanciado: módulos, exclusiones de copia y patrones de verificación.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGINAL_BRAND as BRAND, ORIGINAL_OWNER as OWNER } from '../mfe/config.mjs';
import { UPSTREAM_LIBS } from './identity.mjs';

export const PLATFORM_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const INITIAL_VERSION = '0.1.0';
export const CONFIG_OUT = 'platform.config.json';

/** Repos de aplicación seleccionables con `--modules`: módulo -> { web?, shell?, mfe? }. */
export const APP_MODULES = {
  shell: { kind: 'shell' },
  'auth-bff': { kind: 'bff' },
  'admin-bff': { kind: 'bff' },
  'admin-web': { kind: 'mfe' },
  content: { kind: 'bff' },
  'content-web': { kind: 'mfe' },
  'crm-bff': { kind: 'bff' },
  'crm-web': { kind: 'mfe' },
};
/** Librerías: solo se copian en modo fork (en consume son del upstream). */
export const LIB_MODULES = ['platform', 'ui', 'auth-web'];

export const EXCLUDED_DIRS = new Set([
  '.git',
  'node_modules',
  'coverage',
  'test-results',
  'playwright-report',
  'graphify-out',
  '.turbo',
  '.vite',
  '.idea',
  '.vscode',
]);
export const EXCLUDED_FILES = new Set(['pnpm-lock.yaml', 'CHANGELOG.md', '.DS_Store']);
export const ENV_TEMPLATE = /\.(?:example|template|sample)$/;
// Rutas del propio motor de instanciado: no se copian a un fork de platform (los tests fijan la identidad original).
export const PLATFORM_EXCLUDED = new Set([
  'scripts/instantiate.mjs',
  'scripts/instantiate.test.mjs',
  'scripts/lib/identity.test.mjs',
  'scripts/mfe/config.test.mjs',
]);
export const BINARY_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.pdf',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.zip',
  '.gz',
  '.mp4',
]);
export const CODE_FILE = /\.(?:[cm]?[jt]sx?|vue)$/;
export const FIND = new RegExp(`${BRAND}|${OWNER}`, 'i');
export const LIBS = UPSTREAM_LIBS.join('|');

/** Un `<id>-bff` que no es uno de los repos originales se genera como BFF proxy desde la plantilla. */

export const isProxyOnly = (m) =>
  !APP_MODULES[m] && !LIB_MODULES.includes(m) && /^[a-z][a-z0-9]*-bff$/.test(m);

/** Un `<id>-web` que no es uno de los repos originales se genera como MFE vacío desde `templates/mfe-web`. */
export const isWebOnly = (m) =>
  !APP_MODULES[m] && !LIB_MODULES.includes(m) && /^[a-z][a-z0-9]*-web$/.test(m);

export const NAME_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
