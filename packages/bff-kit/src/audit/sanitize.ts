import { createHash } from 'node:crypto';

export const REASON_MAX = 200;
export const ACTOR_MAX = 200;
export const USER_AGENT_MAX = 120;
// Los caracteres de control son justamente lo que se quiere filtrar.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/** Texto seguro para el log: sin caracteres de control y acotado. */
export function cleanText(value: string | undefined, max: number): string {
  if (value === undefined) return '';
  return value.replace(CONTROL_CHARS, ' ').trim().slice(0, max);
}

/** Enmascara la IP: IPv4 pierde el último octeto (`10.1.2.x`), IPv6 conserva los 3 primeros grupos. */
export function maskIp(ip: string | undefined): string {
  if (!ip) return '';
  const value = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return `${value.split('.').slice(0, 3).join('.')}.x`;
  if (value.includes(':')) return `${value.split(':').slice(0, 3).join(':')}::x`;
  return '';
}

const BROWSERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Edg\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\//, 'Firefox'],
  [/Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
  [/curl\//i, 'curl'],
];
const SYSTEMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad|iOS/, 'iOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
];

/** Resumen `Navegador / Sistema` (sin versión exacta ni identificadores del dispositivo). */
export function summarizeUserAgent(userAgent: string | undefined): string {
  if (!userAgent) return '';
  const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1];
  const system = SYSTEMS.find(([re]) => re.test(userAgent))?.[1];
  if (!browser && !system) return cleanText(userAgent, 40);
  return [browser, system].filter(Boolean).join(' / ');
}

/** Hash corto estable (para claves de idempotencia derivadas). */
export function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}
