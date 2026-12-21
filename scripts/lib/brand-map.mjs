// Mapeo de nombres de token a tokens de marca (sinónimos).
import { COLOR_TOKENS } from './brand-constants.mjs';

// ---------------------------------------------------------------- mapeo a tokens de marca

const GENERIC_PREFIX = new Set([
  'color',
  'colors',
  'colour',
  'semantic',
  'theme',
  'core',
  'global',
  'ref',
  'sys',
  'palette',
  'tokens',
  'base',
  'light',
  'dark',
  'font',
  'fonts',
  'typography',
  'size',
  'sizes',
  'spacing',
  'effect',
  'effects',
]);
const kebab = (s) =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_.\s]+/g, '-')
    .toLowerCase();

const COLOR_SYNONYMS = {
  background: [
    'bg',
    'surface',
    'page',
    'canvas',
    'background-default',
    'bg-default',
    'surface-default',
  ],
  foreground: [
    'fg',
    'text',
    'body',
    'content',
    'text-default',
    'text-primary',
    'on-background',
    'on-surface',
  ],
  card: ['surface-raised', 'surface-container', 'bg-card'],
  'card-foreground': ['on-card'],
  popover: ['surface-overlay', 'overlay'],
  'popover-foreground': ['on-popover'],
  primary: [
    'brand',
    'brand-primary',
    'main',
    'primary-main',
    'primary-default',
    'action',
    'primary-500',
    'brand-500',
  ],
  'primary-foreground': [
    'on-primary',
    'primary-contrast',
    'primary-text',
    'brand-contrast',
    'on-brand',
    'primary-on',
  ],
  secondary: ['brand-secondary', 'secondary-main', 'secondary-default', 'secondary-500'],
  'secondary-foreground': ['on-secondary', 'secondary-contrast', 'secondary-text'],
  muted: ['subtle', 'surface-variant', 'muted-background', 'surface-muted', 'bg-muted'],
  'muted-foreground': [
    'text-muted',
    'text-secondary',
    'text-subtle',
    'on-muted',
    'on-surface-variant',
    'fg-muted',
  ],
  accent: ['accent-main', 'accent-default', 'highlight'],
  'accent-foreground': ['on-accent', 'accent-contrast'],
  destructive: [
    'danger',
    'error',
    'critical',
    'negative',
    'danger-default',
    'error-main',
    'danger-500',
  ],
  'destructive-foreground': [
    'on-destructive',
    'on-danger',
    'on-error',
    'danger-contrast',
    'error-contrast',
    'danger-text',
  ],
  success: ['positive', 'success-main', 'success-default', 'success-500'],
  'success-foreground': ['on-success', 'success-contrast', 'positive-contrast'],
  warning: ['caution', 'warning-main', 'warning-default', 'warning-500'],
  'warning-foreground': ['on-warning', 'warning-contrast', 'caution-contrast'],
  info: ['information', 'info-main', 'info-default', 'info-500'],
  'info-foreground': ['on-info', 'info-contrast'],
  border: ['outline', 'divider', 'stroke', 'border-default', 'border-color'],
  input: ['input-border', 'field-border'],
  ring: ['focus', 'focus-ring', 'outline-focus'],
};
const BASE_SYNONYMS = {
  radius: [
    'border-radius',
    'radii',
    'radii-md',
    'radius-md',
    'radii-base',
    'radius-base',
    'radius-default',
    'rounded',
    'rounded-md',
    'corner',
    'corner-medium',
    'border-radius-md',
    'border-radius-base',
  ],
  'font-sans': [
    'font-family',
    'font-families-sans',
    'font-families-body',
    'font-families-base',
    'font-family-sans',
    'font-family-base',
    'font-family-body',
    'family-sans',
    'family-base',
    'family-body',
    'fonts-body',
    'fonts-sans',
    'font-body',
    'font-base',
    'typeface-sans',
    'sans',
    'body-font',
  ],
  'font-mono': [
    'font-families-mono',
    'font-families-code',
    'font-family-mono',
    'family-mono',
    'fonts-mono',
    'font-code',
    'font-family-code',
    'mono',
    'code',
  ],
  'shadow-sm': [
    'shadow-small',
    'elevation-1',
    'elevation-sm',
    'box-shadow-sm',
    'shadow-1',
    'boxshadow-sm',
  ],
  'shadow-md': [
    'shadow-medium',
    'shadow',
    'shadow-base',
    'shadow-default',
    'elevation-2',
    'elevation-md',
    'box-shadow-md',
    'shadow-2',
    'boxshadow-md',
  ],
  'shadow-lg': [
    'shadow-large',
    'elevation-3',
    'elevation-lg',
    'box-shadow-lg',
    'shadow-3',
    'boxshadow-lg',
  ],
  'layout-sidebar-width': ['sidebar-width'],
  'layout-sidebar-collapsed-width': ['sidebar-collapsed-width'],
  'layout-header-height': ['header-height'],
  'layout-content-max-width': ['content-max-width', 'container-max-width'],
};

export const SYNONYM_INDEX = new Map();
for (const [target, list] of [
  ...Object.entries(COLOR_SYNONYMS),
  ...Object.entries(BASE_SYNONYMS),
]) {
  SYNONYM_INDEX.set(target, target);
  for (const alias of list) SYNONYM_INDEX.set(alias, target);
}

/** Clave normalizada de una ruta: kebab-case, sin prefijos genéricos ni el modo. */
export function normalizeKey(path) {
  const parts = path.map(kebab).filter(Boolean);
  while (parts.length > 1 && GENERIC_PREFIX.has(parts[0])) parts.shift();
  return parts.join('-');
}

/** Token de marca para una ruta (heurística por nombre); `undefined` si no hay coincidencia. */
export function guessToken(path) {
  const key = normalizeKey(path);
  if (SYNONYM_INDEX.has(key)) return SYNONYM_INDEX.get(key);
  const on = /^on-(.+)$/.exec(key);
  if (on && SYNONYM_INDEX.has(on[1]))
    return `${SYNONYM_INDEX.get(on[1])}-foreground`.replace(
      '-foreground-foreground',
      '-foreground',
    );
  const suffix = /^(.+)-(foreground|contrast|text|on)$/.exec(key);
  if (
    suffix &&
    COLOR_SYNONYMS[SYNONYM_INDEX.get(suffix[1])] !== undefined &&
    !SYNONYM_INDEX.get(suffix[1]).endsWith('-foreground')
  ) {
    const candidate = `${SYNONYM_INDEX.get(suffix[1])}-foreground`;
    if (COLOR_TOKENS.includes(candidate)) return candidate;
  }
  // `brand.on-primary`, `brand.primary-contrast`...: el grupo `brand` solo agrupa.
  if (key.startsWith('brand-') && key.length > 6) return guessToken([key.slice(6)]);
  return undefined;
}

export const modeOf = (token) => {
  const segments = [...token.path, token.set ?? ''].map((s) => s.toLowerCase());
  if (segments.some((s) => s === 'dark' || s.endsWith('-dark') || s.startsWith('dark-')))
    return 'dark';
  return 'light';
};

export const stripMode = (path) => path.filter((s) => !/^(light|dark)$/i.test(s));

/**
 * Convierte los tokens leídos en una marca. `map` fuerza el destino: `{ "color.brand.500": "primary", "dark:color.x": "dark.primary" }`.
 * Devuelve `{ brand, report }` con `mapped`, `unmapped` (y sugerencias) y `warnings` (contraste AA, faltantes).
 */
