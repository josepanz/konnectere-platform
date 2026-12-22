import type { Permission, PermissionMode } from '@josepanz/konnectere-contracts';
import { checkBody } from './route-body.js';

export const HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** Tipo de un parámetro de ruta: se valida antes de reenviar (prevención de IDOR por path traversal/inyección). */
export type ParamSpec = 'uuid' | 'int' | 'slug' | { pattern: string };

/** Entrada de `proxy-routes.yaml` / JSON. Solo lo declarado se expone (allowlist). */
export interface ProxyRouteSpec {
  method: HttpMethod | readonly HttpMethod[];
  /** Plantilla con `:param` y, al final, `*`. */
  path: string;
  /** Ruta en el upstream (por defecto igual a `path`); puede reordenar `:param`. */
  upstreamPath?: string;
  /** Permisos requeridos (`<modulo>:<recurso>.<accion>`). Obligatorio salvo `authenticatedOnly`. */
  permission?: string | readonly string[];
  permissionMode?: PermissionMode;
  /** Cualquier sesión válida basta (explícito: sin esto, una ruta sin permiso es un error de configuración). */
  authenticatedOnly?: boolean;
  params?: Readonly<Record<string, ParamSpec>>;
  /**
   * Campos permitidos del cuerpo JSON (primer nivel). **Obligatorio en POST/PUT/PATCH** (`[]` si la operación no lleva
   * cuerpo): sin él la ruta es un error al arrancar, salvo `bodyPassthrough: true`.
   */
  bodyAllowlist?: readonly string[];
  /**
   * Escape explícito: reenvía el cuerpo de una mutación sin allowlist (BOPLA queda en manos del upstream). Avisa al
   * arrancar y queda registrado en cada `PROXY_MUTATION` (`bodyPassthrough: true`). No se combina con `bodyAllowlist`.
   */
  bodyPassthrough?: boolean;
  /** `reject` (por defecto): 400 ante campos no declarados; `strip`: los descarta. */
  bodyMode?: 'reject' | 'strip';
  /** Query params permitidos (si se declara, el resto se descarta). */
  query?: readonly string[];
  maxBodyBytes?: number;
  /** Scope OAuth2 mínimo del token M2M (`client-credentials`/`token-exchange`) para esta ruta. */
  scope?: string;
  /** Campos del cuerpo cuyos valores pueden ir en la auditoría (`PROXY_MUTATION`); el resto nunca. */
  auditFields?: readonly string[];
  timeoutMs?: number;
  /** Reintentar aunque no sea GET/HEAD (el upstream garantiza idempotencia). */
  idempotent?: boolean;
}

type Segment = { kind: 'lit'; value: string } | { kind: 'param'; name: string } | { kind: 'rest' };

export interface CompiledRoute {
  spec: ProxyRouteSpec;
  methods: readonly HttpMethod[];
  segments: readonly Segment[];
  upstreamSegments: readonly Segment[];
  permissions: readonly Permission[];
  mode: PermissionMode;
  paramPatterns: ReadonlyMap<string, RegExp>;
  maxBodyBytes: number | undefined;
}

const PARAM_PATTERNS: Record<'uuid' | 'int' | 'slug', RegExp> = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  int: /^\d{1,18}$/,
  slug: /^[A-Za-z0-9_-]{1,128}$/,
};
const REST_SEGMENT = /^[A-Za-z0-9._~-]{1,256}$/;
const PERMISSION = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$|^platform:admin$/;
const PARAM_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

function compileSegments(path: string, label: string): Segment[] {
  if (!path.startsWith('/')) throw new Error(`${label}: la ruta debe empezar con '/': ${path}`);
  const parts = path.split('/').slice(1);
  if (parts.length === 1 && parts[0] === '') return [];
  return parts.map((part, index) => {
    if (part === '*') {
      if (index !== parts.length - 1)
        throw new Error(`${label}: '*' solo puede ir al final: ${path}`);
      return { kind: 'rest' } as const;
    }
    if (part.startsWith(':')) {
      const name = part.slice(1);
      if (!PARAM_NAME.test(name)) throw new Error(`${label}: parámetro inválido '${part}'`);
      return { kind: 'param', name } as const;
    }
    if (!/^[A-Za-z0-9._~-]+$/.test(part) || part === '.' || part === '..') {
      throw new Error(`${label}: segmento inválido '${part}'`);
    }
    return { kind: 'lit', value: part } as const;
  });
}

function toList<T>(value: T | readonly T[] | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? (value as readonly T[]) : [value as T];
}

function paramPatterns(
  spec: ProxyRouteSpec,
  names: readonly string[],
  label: string,
): Map<string, RegExp> {
  const out = new Map<string, RegExp>();
  for (const name of names) {
    const declared = spec.params?.[name] ?? 'slug';
    if (typeof declared === 'string') {
      if (!(declared in PARAM_PATTERNS))
        throw new Error(`${label}: tipo de parámetro desconocido '${declared}'`);
      out.set(name, PARAM_PATTERNS[declared]);
    } else {
      try {
        out.set(name, new RegExp(`^(?:${declared.pattern})$`));
      } catch {
        throw new Error(`${label}: patrón inválido para '${name}'`);
      }
    }
  }
  return out;
}

function routeKey(method: string, segments: readonly Segment[]): string {
  const shape = segments.map((s) => (s.kind === 'lit' ? s.value : s.kind === 'param' ? ':' : '*'));
  return `${method} ${shape.join('/')}`;
}

function checkUpstreamSegments(
  upstream: readonly Segment[],
  segments: readonly Segment[],
  names: readonly string[],
  label: string,
): void {
  for (const s of upstream) {
    if (s.kind === 'param' && !names.includes(s.name)) {
      throw new Error(`${label}: upstreamPath usa ':${s.name}' que no está en path`);
    }
    if (s.kind === 'rest' && !segments.some((x) => x.kind === 'rest')) {
      throw new Error(`${label}: upstreamPath usa '*' que no está en path`);
    }
  }
}

function checkAuthorization(
  spec: ProxyRouteSpec,
  permissions: readonly string[],
  label: string,
): void {
  for (const p of permissions) {
    if (!PERMISSION.test(p)) throw new Error(`${label}: permiso inválido '${p}'`);
  }
  if (permissions.length === 0 && !spec.authenticatedOnly) {
    throw new Error(
      `${label}: ${spec.path} no declara permission (usar authenticatedOnly: true si basta la sesión)`,
    );
  }
}

function compileOne(spec: ProxyRouteSpec, label: string, seen: Set<string>): CompiledRoute {
  const methods = toList(spec.method).map((m) => String(m).toUpperCase() as HttpMethod);
  if (methods.length === 0 || methods.some((m) => !HTTP_METHODS.includes(m))) {
    throw new Error(`${label}: method inválido (${HTTP_METHODS.join('|')})`);
  }
  if (typeof spec.path !== 'string') throw new Error(`${label}: falta path`);
  const segments = compileSegments(spec.path, label);
  const upstreamSegments = compileSegments(spec.upstreamPath ?? spec.path, `${label}.upstreamPath`);
  const names = segments.flatMap((s) => (s.kind === 'param' ? [s.name] : []));
  checkUpstreamSegments(upstreamSegments, segments, names, label);
  const permissions = toList(spec.permission) as readonly string[];
  checkAuthorization(spec, permissions, label);
  checkBody(spec, methods, label);
  for (const method of methods) {
    const key = routeKey(method, segments);
    if (seen.has(key)) throw new Error(`${label}: ruta duplicada ${method} ${spec.path}`);
    seen.add(key);
  }
  return {
    spec,
    methods,
    segments,
    upstreamSegments,
    permissions: permissions as Permission[],
    mode: spec.permissionMode ?? 'any',
    paramPatterns: paramPatterns(spec, names, label),
    maxBodyBytes: spec.maxBodyBytes,
  };
}

export interface CompileRoutesOptions {
  /** Avisos al arrancar (rutas con `bodyPassthrough: true`). */
  warn?: (message: string) => void;
}

/**
 * Compila y valida las rutas. Deny-by-default: una ruta sin permiso (y sin `authenticatedOnly`) es un error, y una
 * mutación POST/PUT/PATCH sin `bodyAllowlist` también (salvo `bodyPassthrough: true`, que se avisa).
 */
export function compileRoutes(
  specs: readonly ProxyRouteSpec[],
  options: CompileRoutesOptions = {},
): CompiledRoute[] {
  const seen = new Set<string>();
  const routes = specs.map((spec, index) => compileOne(spec, `routes[${index}]`, seen));
  for (const route of routes.filter((r) => r.spec.bodyPassthrough === true)) {
    options.warn?.(
      `${route.methods.join('/')} ${route.spec.path}: bodyPassthrough sin bodyAllowlist (el cuerpo se reenvía sin filtrar)`,
    );
  }
  return routes;
}

export type RouteMatch =
  | { kind: 'match'; route: CompiledRoute; params: Record<string, string>; rest: string[] }
  | { kind: 'not-found' }
  | { kind: 'method-not-allowed'; allow: HttpMethod[] }
  | { kind: 'bad-path' }
  | { kind: 'bad-param'; name: string };

const FORBIDDEN_RAW = /%2f|%5c|%00|\\|\p{Cc}/iu;
const CONTROL = /\p{Cc}/u;

function decodeSegment(part: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(part);
  } catch {
    return undefined;
  }
  const ambiguous = decoded === '' || decoded === '.' || decoded === '..' || decoded.includes('/');
  return ambiguous || CONTROL.test(decoded) ? undefined : decoded;
}

/** Divide el pathname crudo en segmentos decodificados; `undefined` si es un intento de traversal o ambiguo. */
export function safeSegments(rawPath: string): string[] | undefined {
  if (!rawPath.startsWith('/') || FORBIDDEN_RAW.test(rawPath)) return undefined;
  const raw = rawPath.split('/').slice(1);
  if (raw.length > 0 && raw[raw.length - 1] === '') raw.pop();
  const out: string[] = [];
  for (const part of raw) {
    const decoded = decodeSegment(part);
    if (decoded === undefined) return undefined;
    out.push(decoded);
  }
  return out;
}

type Matched = { params: Record<string, string>; rest: string[] };

function matchRest(
  params: Record<string, string>,
  parts: string[],
  from: number,
): Matched | 'bad' | undefined {
  const rest = parts.slice(from);
  if (rest.length === 0) return undefined;
  return rest.every((r) => REST_SEGMENT.test(r)) ? { params, rest } : 'bad';
}

function matchSegments(route: CompiledRoute, parts: string[]): Matched | 'bad' | undefined {
  const params: Record<string, string> = {};
  for (let i = 0; i < route.segments.length; i += 1) {
    const segment = route.segments[i] as Segment;
    if (segment.kind === 'rest') return matchRest(params, parts, i);
    const part = parts[i];
    if (part === undefined) return undefined;
    if (segment.kind === 'param') params[segment.name] = part;
    else if (segment.value !== part) return undefined;
  }
  return parts.length === route.segments.length ? { params, rest: [] } : undefined;
}

/** Busca la ruta declarada. Distingue 404 (no declarada) de 405 (declarada con otro método). */
export function matchRoute(
  routes: readonly CompiledRoute[],
  method: string,
  rawPath: string,
): RouteMatch {
  const parts = safeSegments(rawPath);
  if (!parts) return { kind: 'bad-path' };
  const allow = new Set<HttpMethod>();
  for (const route of routes) {
    const matched = matchSegments(route, parts);
    if (matched === undefined) continue;
    if (matched === 'bad') return { kind: 'bad-path' };
    if (!route.methods.includes(method.toUpperCase() as HttpMethod)) {
      route.methods.forEach((m) => allow.add(m));
      continue;
    }
    for (const [name, value] of Object.entries(matched.params)) {
      if (!route.paramPatterns.get(name)?.test(value)) return { kind: 'bad-param', name };
    }
    return { kind: 'match', route, params: matched.params, rest: matched.rest };
  }
  return allow.size > 0 ? { kind: 'method-not-allowed', allow: [...allow] } : { kind: 'not-found' };
}

/** Path del upstream con los parámetros ya validados y codificados. */
export function buildUpstreamPath(
  route: CompiledRoute,
  params: Record<string, string>,
  rest: readonly string[],
): string {
  const parts = route.upstreamSegments.map((s) => {
    if (s.kind === 'lit') return s.value;
    if (s.kind === 'param') return encodeURIComponent(params[s.name] as string);
    return rest.map(encodeURIComponent).join('/');
  });
  return `/${parts.join('/')}`;
}

// ---------------------------------------------------------------- carga (JSON o subconjunto de YAML)

type Scalar = string | number | boolean | null;
type YamlValue = Scalar | YamlValue[] | { [key: string]: YamlValue };

function stripComment(line: string): string {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i] as string;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1] as string))) return line.slice(0, i);
  }
  return line;
}

function scalar(text: string): Scalar {
  const t = text.trim();
  if (
    (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
    (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  )
    return t.slice(1, -1);
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null' || t === '~' || t === '') return null;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
}

function splitTop(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '{') depth += 1;
    else if (c === ']' || c === '}') depth -= 1;
    if (c === ',' && depth === 0 && !quote) {
      out.push(current);
      current = '';
    } else current += c;
  }
  if (current.trim() !== '') out.push(current);
  return out;
}

function keyValue(text: string): [string, string] | undefined {
  const t = text.trim();
  const colon = t.endsWith(':') ? t.length - 1 : t.indexOf(': ');
  if (colon <= 0) return undefined;
  const key = t.slice(0, colon);
  if (!/^[\w.*-]+$/.test(key)) return undefined;
  return [key, t.slice(colon + 1).trim()];
}

function flow(text: string): YamlValue {
  const t = text.trim();
  if (t.startsWith('[') && t.endsWith(']')) return splitTop(t.slice(1, -1)).map(flow);
  if (t.startsWith('{') && t.endsWith('}')) {
    const out: { [key: string]: YamlValue } = {};
    for (const pair of splitTop(t.slice(1, -1))) {
      const kv = keyValue(pair);
      if (!kv) throw new Error(`YAML: par inválido '${pair.trim()}'`);
      out[kv[0]] = flow(kv[1]);
    }
    return out;
  }
  return scalar(t);
}

interface Line {
  indent: number;
  text: string;
}

function parseBlock(lines: Line[], start: number, indent: number): [YamlValue, number] {
  const first = lines[start] as Line;
  if (first.text.startsWith('- ') || first.text === '-') return parseSequence(lines, start, indent);
  const out: { [key: string]: YamlValue } = {};
  let i = start;
  while (i < lines.length && (lines[i] as Line).indent === indent) {
    const kv = keyValue((lines[i] as Line).text);
    if (!kv) throw new Error(`YAML: línea inválida '${(lines[i] as Line).text}'`);
    i += 1;
    if (kv[1] !== '') out[kv[0]] = flow(kv[1]);
    else if (i < lines.length && (lines[i] as Line).indent > indent) {
      const [value, next] = parseBlock(lines, i, (lines[i] as Line).indent);
      out[kv[0]] = value;
      i = next;
    } else out[kv[0]] = null;
  }
  return [out, i];
}

function parseSequence(lines: Line[], start: number, indent: number): [YamlValue, number] {
  const out: YamlValue[] = [];
  let i = start;
  while (
    i < lines.length &&
    (lines[i] as Line).indent === indent &&
    (lines[i] as Line).text.startsWith('-')
  ) {
    const item = (lines[i] as Line).text.slice(1).trim();
    if (item === '') {
      i += 1;
      continue;
    }
    if (item.startsWith('{') || item.startsWith('[') || !keyValue(item)) {
      out.push(flow(item));
      i += 1;
      continue;
    }
    // Mapa en bloque: la primera clave va en la línea del guion; las siguientes, alineadas con ella.
    const inner =
      indent +
      ((lines[i] as Line).text.length - (lines[i] as Line).text.slice(1).trimStart().length);
    const sub: Line[] = [{ indent: inner, text: item }];
    i += 1;
    while (i < lines.length && (lines[i] as Line).indent > indent) {
      sub.push(lines[i] as Line);
      i += 1;
    }
    out.push(parseBlock(sub, 0, inner)[0]);
  }
  return [out, i];
}

/** Subconjunto de YAML suficiente para `proxy-routes.yaml` (listas, mapas, flow `[..]`/`{..}`, comentarios). */
export function parseYamlSubset(text: string): YamlValue {
  const lines: Line[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.includes('\t')) throw new Error('YAML: no se admiten tabulaciones');
    const clean = stripComment(raw).trimEnd();
    if (clean.trim() === '') continue;
    lines.push({ indent: clean.length - clean.trimStart().length, text: clean.trim() });
  }
  if (lines.length === 0) return null;
  return parseBlock(lines, 0, (lines[0] as Line).indent)[0];
}

/** Rutas desde el contenido de `proxy-routes.yaml` o JSON (lista, o `{ routes: [...] }`). */
export function parseRoutes(source: string): ProxyRouteSpec[] {
  const trimmed = source.trim();
  const data: unknown =
    trimmed.startsWith('[') || trimmed.startsWith('{')
      ? JSON.parse(trimmed)
      : parseYamlSubset(source);
  const list = Array.isArray(data) ? data : (data as { routes?: unknown } | null)?.routes;
  if (!Array.isArray(list))
    throw new Error('proxy-routes: se esperaba una lista de rutas (o { routes: [...] })');
  return list as ProxyRouteSpec[];
}
