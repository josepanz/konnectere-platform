// Importador de tokens de marca: W3C Design Tokens (DTCG), Style Dictionary y Tokens Studio -> `brand.json`.
// Sin efectos (el CLI está en `scripts/knx-brand.mjs`). El `brand.json` resultante lo valida de nuevo `brandFromConfig`
// de la librería de UI al cargarlo; `validateBrand` espeja sus reglas (mantener sincronizado con `src/theme/brand-config.ts`).

import { BASE_TOKENS, COLOR_TOKENS } from './brand-constants.mjs';
import { contrastRatio, parseColor } from './brand-color.mjs';
import { cssValue, resolveRefs } from './brand-tokens.mjs';
import { SYNONYM_INDEX, guessToken, modeOf, normalizeKey, stripMode } from './brand-map.mjs';

export { BASE_TOKENS, COLOR_TOKENS, FORMATS } from './brand-constants.mjs';
export { contrastRatio, parseColor } from './brand-color.mjs';
export { cssValue, detectFormat, readTokens } from './brand-tokens.mjs';
export { guessToken, normalizeKey } from './brand-map.mjs';

/** Valor CSS resuelto de un token, o `{ error }` si hay referencias rotas. */
function valueOf(token, index) {
  try {
    return { value: cssValue(resolveRefs(token.raw, index), token.type) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** Destino y modo de un token: el `--map` gana; `light.`/`dark.` fuerzan el modo. */
function targetOf(token, forced) {
  const fullPath = token.path.join('.');
  const override =
    forced.get(fullPath.toLowerCase()) ??
    (token.set ? forced.get(`${token.set}.${fullPath}`.toLowerCase()) : undefined);
  const guessed = override ?? guessToken(stripMode(token.path));
  const prefixed = /^(light|dark)\.(.+)$/.exec(guessed ?? '');
  return {
    target: prefixed ? prefixed[2] : guessed,
    mode: prefixed ? prefixed[1] : modeOf(token),
    forced: override !== undefined,
  };
}

function bucketFor(target, mode, buckets) {
  if (COLOR_TOKENS.includes(target)) return mode === 'dark' ? buckets.dark : buckets.light;
  return BASE_TOKENS.includes(target) ? buckets.base : undefined;
}

/** Ubica un token en su cubeta o lo reporta como no mapeado. */
function place(token, resolved, forced, ctx) {
  const path = token.path.join('.');
  const { value } = resolved;
  const { target, mode, forced: wasForced } = targetOf(token, forced);
  if (!target) {
    ctx.report.unmapped.push({
      path,
      value,
      type: token.type,
      reason: 'sin coincidencia por nombre',
      suggestion: suggestFor(token, value),
    });
    return;
  }
  const bucket = bucketFor(target, mode, ctx.buckets);
  if (!bucket) ctx.report.unmapped.push({ path, value, reason: `destino desconocido '${target}'` });
  else if (target in bucket)
    ctx.report.unmapped.push({
      path,
      value,
      reason: `duplicado: '${target}' ya viene de otro token`,
    });
  else {
    bucket[target] = value;
    ctx.report.mapped.push({
      path,
      to: target,
      mode: bucket === ctx.buckets.base ? 'base' : mode,
      value,
      forced: wasForced,
    });
  }
}

function tokenIndex(tokens) {
  const index = new Map();
  for (const t of tokens) {
    index.set(t.path.join('.').toLowerCase(), t.raw);
    if (t.set) index.set(`${t.set}.${t.path.join('.')}`.toLowerCase(), t.raw);
  }
  return index;
}

const META_KEYS = ['title', 'logoUrl', 'logoDarkUrl', 'faviconUrl', 'fontCssUrl'];

/**
 * Convierte los tokens leídos en una marca. `map` fuerza el destino: `{ "color.brand.500": "primary", "dark:color.x": "dark.primary" }`.
 * Devuelve `{ brand, report }` con `mapped`, `unmapped` (y sugerencias) y `warnings` (contraste AA, faltantes).
 */
export function buildBrand(tokens, { map = {}, meta = {}, fillForeground = false } = {}) {
  const index = tokenIndex(tokens);
  const buckets = { light: {}, dark: {}, base: {} };
  const report = { mapped: [], unmapped: [], suggestions: [], warnings: [] };
  const forced = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  for (const token of tokens) {
    const resolved = valueOf(token, index);
    if (resolved.error)
      report.unmapped.push({ path: token.path.join('.'), reason: resolved.error });
    else place(token, resolved, forced, { buckets, report });
  }
  const { light, dark, base } = buckets;
  checkContrast({ light, dark }, report, fillForeground);
  if (Object.keys(dark).length === 0 && Object.keys(light).length > 0) {
    report.warnings.push('no hay tokens de modo oscuro: se usará el predeterminado de la UI');
  }
  const filled = (obj) => (Object.keys(obj).length > 0 ? obj : undefined);
  const parts = { light: filled(light), dark: filled(dark), base: filled(base) };
  const optional = Object.fromEntries(
    [...META_KEYS.map((k) => [k, meta[k]]), ...Object.entries(parts)].filter(([, v]) => v),
  );
  return { brand: { id: meta.id, name: meta.name ?? meta.id, ...optional }, report };
}

function suggestFor(token, value) {
  const colorLike = token.type === 'color' || parseColor(value) !== undefined;
  const key = normalizeKey(stripMode(token.path));
  const closest = [...SYNONYM_INDEX.keys()].find(
    (alias) => key.includes(alias) || alias.includes(key),
  );
  const target = closest ? SYNONYM_INDEX.get(closest) : colorLike ? 'primary' : undefined;
  return target ? { map: { [token.path.join('.')]: target } } : undefined;
}

const PAIRS = [
  ['primary', 'primary-foreground'],
  ['background', 'foreground'],
  ['secondary', 'secondary-foreground'],
  ['destructive', 'destructive-foreground'],
  ['card', 'card-foreground'],
];

function checkPair(mode, tokens, [bg, fg], ctx) {
  const { report, fill } = ctx;
  if (!tokens[bg]) return;
  if (!tokens[fg]) {
    const best =
      contrastRatio(tokens[bg], '#ffffff') >= (contrastRatio(tokens[bg], '#000000') ?? 0)
        ? '#ffffff'
        : '#000000';
    report.suggestions.push({
      mode,
      token: fg,
      value: best,
      reason: `falta ${fg}; ${best} da el mejor contraste con ${bg}`,
    });
    if (fill && contrastRatio(tokens[bg], best) !== undefined) tokens[fg] = best;
    return;
  }
  const ratio = contrastRatio(tokens[bg], tokens[fg]);
  if (ratio === undefined) {
    report.warnings.push(
      `${mode}: no se pudo calcular el contraste ${bg}/${fg} (formato de color no soportado)`,
    );
  } else if (ratio < 4.5) {
    report.warnings.push(
      `${mode}: contraste ${bg}/${fg} = ${ratio.toFixed(2)}:1, menor a AA (4.5:1)`,
    );
  }
}

function checkContrast(modes, report, fill) {
  for (const [mode, tokens] of Object.entries(modes)) {
    for (const pair of PAIRS) checkPair(mode, tokens, pair, { report, fill });
  }
}

// ---------------------------------------------------------------- validación (espejo de brandFromConfig)

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOR_FUNCTION = /^(?:oklch|oklab|rgb|rgba|hsl|hsla)\(([0-9a-z\s.,%/+-]*)\)$/i;
const FORBIDDEN = /[;{}<>\\]|url\(|@import|expression\(|\/\*|javascript:/i;
const CONTROL = /\p{Cc}/u;

function tokenIssue(key, name, value, names) {
  if (!names.includes(name)) return `"${key}.${name}" no es un token conocido`;
  const text = String(value).trim();
  const colorOk = key === 'base' || HEX_COLOR.test(text) || COLOR_FUNCTION.test(text);
  const unsafe =
    !text || text.length > 200 || FORBIDDEN.test(text) || CONTROL.test(text) || !colorOk;
  return unsafe ? `"${key}.${name}" tiene un valor no permitido: ${text.slice(0, 60)}` : undefined;
}

/** Problemas de una marca según las reglas de `brandFromConfig`. `[]` = válida. */
export function validateBrand(brand) {
  const issues = [];
  const idOk =
    typeof brand.id === 'string' && /^[a-z][a-z0-9-]*$/.test(brand.id) && brand.id.length <= 60;
  if (!idOk) issues.push('"id" debe ser kebab-case en minúsculas (use --id)');
  if (typeof brand.name !== 'string' || brand.name.trim() === '')
    issues.push('"name" es obligatorio (use --name o --id)');
  const groups = { light: COLOR_TOKENS, dark: COLOR_TOKENS, base: BASE_TOKENS };
  for (const [key, names] of Object.entries(groups)) {
    for (const [name, value] of Object.entries(brand[key] ?? {})) {
      const issue = tokenIssue(key, name, value, names);
      if (issue) issues.push(issue);
    }
  }
  return issues;
}
