// Lectura de tokens (W3C Design Tokens, Style Dictionary, Tokens Studio): aplanado, alias y valores CSS.
import { FORMATS } from './brand-constants.mjs';

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------- lectura: aplanado por formato

/** Detecta el formato por la forma del documento. */
export function detectFormat(doc) {
  if (!isRecord(doc)) throw new Error('el archivo de tokens debe ser un objeto JSON');
  if ('$metadata' in doc || '$themes' in doc) return 'tokens-studio';
  const leaves = [];
  const visit = (node, depth) => {
    if (!isRecord(node) || depth > 12) return;
    if ('$value' in node) leaves.push('w3c');
    else if ('value' in node && !isRecord(node.value)) leaves.push('value');
    else if ('value' in node) leaves.push('value');
    else Object.values(node).forEach((child) => visit(child, depth + 1));
  };
  visit(doc, 0);
  if (leaves.includes('w3c')) return 'w3c';
  if (leaves.includes('value')) {
    // Tokens Studio usa sets de primer nivel con `type` de tipo camelCase (borderRadius, boxShadow, fontFamilies...).
    const text = JSON.stringify(doc);
    return /"type":"(?:borderRadius|boxShadow|fontFamilies|sizing|spacing|typography)"/.test(text)
      ? 'tokens-studio'
      : 'style-dictionary';
  }
  throw new Error(
    'no se reconocen tokens: se esperaba `$value` (W3C), `value` (Style Dictionary/Tokens Studio)',
  );
}

/** Aplana un árbol de tokens: [{ path: string[], raw, type }] heredando `$type` de los grupos (W3C). */
function flatten(node, { valueKey, path = [], inheritedType, out = [] }) {
  if (!isRecord(node)) return out;
  if (valueKey in node) {
    out.push({ path, raw: node[valueKey], type: node.$type ?? node.type ?? inheritedType });
    return out;
  }
  const type = node.$type ?? node.type ?? inheritedType;
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$')) continue;
    const next = typeof type === 'string' ? type : inheritedType;
    flatten(child, { valueKey, path: [...path, key], inheritedType: next, out });
  }
  return out;
}

/** Tokens en forma común: `{ path, raw, type, set? }` (set = conjunto de Tokens Studio). */
export function readTokens(doc, format = detectFormat(doc)) {
  if (!FORMATS.includes(format))
    throw new Error(`formato inválido: ${format} (${FORMATS.join('|')})`);
  if (format === 'w3c') return flatten(doc, { valueKey: '$value' });
  if (format === 'style-dictionary') return flatten(doc, { valueKey: 'value' });
  const sets = Object.entries(doc).filter(
    ([key, value]) => !key.startsWith('$') && isRecord(value),
  );
  return sets.flatMap(([set, tree]) =>
    flatten(tree, { valueKey: 'value' }).map((t) => ({ ...t, set })),
  );
}

// ---------------------------------------------------------------- referencias y valores

function lookup(index, ref) {
  const key = ref.toLowerCase();
  // Style Dictionary referencia con el sufijo `.value`.
  return index.get(key) ?? index.get(key.replace(/\.\$?value$/, ''));
}

/** Resuelve `{a.b.c}` (con guardia de ciclos). Los alias se buscan por ruta completa, con o sin el conjunto. */
export function resolveRefs(value, index, seen = new Set()) {
  if (typeof value === 'string') {
    const whole = /^\{([^{}]+)\}$/.exec(value.trim());
    const replace = (ref) => {
      if (seen.has(ref)) throw new Error(`referencia circular: ${[...seen, ref].join(' -> ')}`);
      const target = lookup(index, ref);
      if (target === undefined) throw new Error(`referencia sin resolver: {${ref}}`);
      return resolveRefs(target, index, new Set([...seen, ref]));
    };
    if (whole) return replace(whole[1]);
    return value.replace(/\{([^{}]+)\}/g, (_m, ref) => String(replace(ref)));
  }
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, index, seen));
  if (isRecord(value))
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolveRefs(v, index, seen)]),
    );
  return value;
}

const to255 = (n) => Math.round(Math.min(1, Math.max(0, n)) * 255);
const hex2 = (n) => to255(n).toString(16).padStart(2, '0');

/** Valor CSS de un token (strings tal cual; objetos DTCG de color/dimensión/sombra y tipografías). */
export function cssValue(value, type) {
  if (typeof value === 'number') return type === 'dimension' ? `${value}px` : String(value);
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    if (type === 'shadow' || type === 'boxShadow' || value.every(isRecord))
      return value.map((v) => cssValue(v, type)).join(', ');
    return value
      .map((f) => (/[\s,]/.test(String(f)) && !/^["']/.test(String(f)) ? `"${f}"` : String(f)))
      .join(', ');
  }
  if (!isRecord(value)) return String(value);
  if ('colorSpace' in value) return dtcgColor(value);
  if ('value' in value && 'unit' in value) return `${value.value}${value.unit}`;
  if ('offsetX' in value || 'x' in value) return cssShadow(value);
  throw new Error(`valor no soportado: ${JSON.stringify(value)}`);
}

function dtcgColor({ colorSpace, components, hex }) {
  if (typeof hex === 'string') return hex;
  const [a, b, c] = components;
  if (colorSpace === 'srgb') return `#${hex2(a)}${hex2(b)}${hex2(c)}`;
  if (colorSpace === 'hsl') return `hsl(${a} ${b}% ${c}%)`;
  if (colorSpace === 'oklch') return `oklch(${a} ${b} ${c})`;
  if (colorSpace === 'oklab') return `oklab(${a} ${b} ${c})`;
  throw new Error(`espacio de color no soportado: ${colorSpace}`);
}

function cssShadow(s) {
  const dim = (v) =>
    isRecord(v) ? cssValue(v) : /^-?[\d.]+$/.test(String(v)) ? `${v}px` : String(v);
  const parts = [
    dim(s.offsetX ?? s.x ?? 0),
    dim(s.offsetY ?? s.y ?? 0),
    dim(s.blur ?? 0),
    dim(s.spread ?? 0),
    cssValue(s.color ?? '#000000'),
  ];
  return `${s.type === 'innerShadow' ? 'inset ' : ''}${parts.join(' ')}`;
}
