import type { HttpMethod, ProxyRouteSpec } from './routes.js';

const BODY_METHODS: readonly HttpMethod[] = ['POST', 'PUT', 'PATCH'];

/** BOPLA: toda mutación con cuerpo declara `bodyAllowlist` (o el escape `bodyPassthrough: true`). */
export function checkBody(
  spec: ProxyRouteSpec,
  methods: readonly HttpMethod[],
  label: string,
): void {
  const allowlist = spec.bodyAllowlist;
  if (
    allowlist !== undefined &&
    (!Array.isArray(allowlist) || allowlist.some((f) => typeof f !== 'string' || f === ''))
  )
    throw new Error(`${label}: bodyAllowlist debe ser una lista de nombres de campo`);
  if (spec.bodyPassthrough !== undefined && typeof spec.bodyPassthrough !== 'boolean')
    throw new Error(`${label}: bodyPassthrough debe ser true o false`);
  if (spec.bodyPassthrough === true && allowlist !== undefined)
    throw new Error(`${label}: bodyAllowlist y bodyPassthrough son excluyentes (${spec.path})`);
  const mutating = methods.filter((m) => BODY_METHODS.includes(m));
  if (mutating.length > 0 && allowlist === undefined && spec.bodyPassthrough !== true) {
    throw new Error(
      `${label}: ${mutating.join('/')} ${spec.path} requiere bodyAllowlist (campos permitidos del cuerpo; [] si no ` +
        'lleva cuerpo) o, como escape explícito, bodyPassthrough: true',
    );
  }
}
