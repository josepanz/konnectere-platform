// Variables `{{...}}` de las plantillas de repo que no dependen del destino: versiones de las librerías del ecosistema y
// derivados del id del módulo (para el MFE vacío de templates/mfe-web).
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGINAL_BRAND } from '../mfe/config.mjs';

const PLATFORM = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const versionOf = (file, fallback) => {
  try {
    return `^${JSON.parse(readFileSync(file, 'utf8')).version}`;
  } catch {
    return fallback;
  }
};

let cache;
/** Versiones (rango caret) de las librerías: paquetes de platform y, para ui/auth-web, sus repos hermanos. */
export function libraryVersions() {
  cache ??= {
    '{{BFF_KIT_VERSION}}': versionOf(join(PLATFORM, 'packages/bff-kit/package.json'), '*'),
    '{{CONFIGS_VERSION}}': versionOf(join(PLATFORM, 'packages/eslint-config/package.json'), '*'),
    // Sin la copia local de los repos hermanos, el mínimo conocido.
    '{{UI_VERSION}}': versionOf(
      join(PLATFORM, '..', `${ORIGINAL_BRAND}-ui/package.json`),
      '^1.1.0',
    ),
    '{{AUTH_WEB_VERSION}}': versionOf(
      join(PLATFORM, '..', `${ORIGINAL_BRAND}-auth-web/package.json`),
      '^1.1.0',
    ),
  };
  return cache;
}

const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);

/** `sales-orders` -> `{{MODULE_CAMEL}}` salesOrders, `{{MODULE_TITLE}}` Sales Orders, `{{MODULE_SNAKE}}` sales_orders. */
export function moduleVars(module) {
  if (!module) return {};
  const words = module.split('-');
  return {
    '{{MODULE_CAMEL}}': words.map((w, i) => (i === 0 ? w : capital(w))).join(''),
    '{{MODULE_TITLE}}': words.map(capital).join(' '),
    '{{MODULE_SNAKE}}': words.join('_'),
  };
}

/** Todas las variables independientes del destino para `module`. */
export function templateVars(module) {
  return { ...libraryVersions(), ...moduleVars(module) };
}
