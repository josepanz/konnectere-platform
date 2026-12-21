// Color: parseo de CSS y contraste WCAG 2.x.
// ---------------------------------------------------------------- color: parseo y contraste WCAG

function srgbFromOklab(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const num = (text) =>
  text.endsWith('%') ? Number.parseFloat(text) / 100 : Number.parseFloat(text);

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function parseHex(text) {
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  if (!hex || ![3, 4, 6, 8].includes(hex.length)) return undefined;
  const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255);
}

/** sRGB no lineal (0..1) de una función CSS: `rgb()`, `hsl()`; `oklch()`/`oklab()` devuelven sRGB lineal directo. */
function parseFunction(text) {
  const fn = /^([a-z]+)\(([^)]*)\)$/.exec(text);
  const [x, y, z] = fn ? fn[2].split(/[\s,/]+/).filter(Boolean) : [];
  if (z === undefined) return undefined;
  switch (fn[1]) {
    case 'rgb':
    case 'rgba':
      return { rgb: [x, y, z].map((v) => (v.endsWith('%') ? num(v) : Number.parseFloat(v) / 255)) };
    case 'hsl':
    case 'hsla':
      return { rgb: hslToRgb(Number.parseFloat(x), num(y), num(z)) };
    case 'oklch': {
      const hue = (Number.parseFloat(z) * Math.PI) / 180;
      const chroma = Number.parseFloat(y);
      return {
        linear: srgbFromOklab(num(x), chroma * Math.cos(hue), chroma * Math.sin(hue)).map(clamp01),
      };
    }
    case 'oklab':
      return {
        linear: srgbFromOklab(num(x), Number.parseFloat(y), Number.parseFloat(z)).map(clamp01),
      };
    default:
      return undefined;
  }
}

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Color CSS -> [r, g, b] lineales (0..1); `undefined` si no se puede interpretar. */
export function parseColor(input) {
  const text = String(input).trim().toLowerCase();
  const hex = parseHex(text);
  const parsed = hex ? { rgb: hex } : parseFunction(text);
  if (!parsed) return undefined;
  if (parsed.linear) return parsed.linear;
  return parsed.rgb.some(Number.isNaN) ? undefined : parsed.rgb.map(toLinear);
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Relación de contraste WCAG 2.x entre dos colores CSS; `undefined` si alguno no se puede interpretar. */
export function contrastRatio(a, b) {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return undefined;
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}
