// Elecciones de instalación (wizard de `knx:new` y `knx:config`): esquema, defaults, validación y artefactos generados.
// Sin efectos salvo las lecturas inyectables (`exists`). Se guarda en `platform.config.json` bajo `choices`.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  BUSINESS_BFFS,
  COOKIE_MODULES,
  DEFAULT_COOKIE_PREFIX,
  MAPPED_SOURCES,
  actorEnabled,
  defaultCookiePrefix,
} from './choices-constants.mjs';

export * from './choices-constants.mjs';
import { validateChoices } from './choices-validate.mjs';

export { validateChoices };

/** Detecta qué piezas existen. `platformRoot` y `source` (carpeta con los repos originales) son inyectables. */
export function detectAvailability({ platformRoot, source, exists = existsSync, read }) {
  const has = (...parts) => exists(join(platformRoot, ...parts));
  const authPresets = join(
    source ?? '',
    `${['konne', 'ctere'].join('')}-auth-bff`,
    'src/config/provider-presets.ts',
  );
  const guardian =
    Boolean(source) &&
    exists(authPresets) &&
    (read ? read(authPresets).includes('guardian') : true);
  return {
    guardian,
    allinone: has('packages', 'allinone'),
    crud: has('scripts', 'crud.mjs'),
    otel: has('packages', 'bff-kit', 'src', 'telemetry'),
    proxy: has('packages', 'bff-kit', 'src', 'proxy'),
  };
}

/**
 * Piezas ya instaladas en una instancia creada: las que sus elecciones usan y `pending` no lista (si hubieran faltado,
 * knx:new las habría registrado como pendientes) y el preset guardian si el auth-bff hermano lo trae (`dest` = carpeta
 * de la instancia).
 */
export function instanceAvailability(
  config,
  { dest, exists = existsSync, read = (p) => readFileSync(p, 'utf8') } = {},
) {
  const installed = {};
  const { pending: required } = validateChoices(config.choices ?? {}, {
    modules: config.modules ?? [],
    available: {},
    allowPending: true,
    exists: () => true,
  });
  for (const piece of required)
    if (!(config.pending ?? []).includes(piece)) installed[piece] = true;
  if (dest && config.name) {
    const presets = join(dest, `${config.name}-auth-bff`, 'src/config/provider-presets.ts');
    if (exists(presets) && read(presets).includes('guardian')) installed.guardian = true;
  }
  return installed;
}

/** Unión de disponibilidades (una pieza está disponible si alguna fuente la ve). */
export function mergeAvailability(...list) {
  const out = {};
  for (const a of list) for (const [k, v] of Object.entries(a ?? {})) out[k] = Boolean(out[k] || v);
  return out;
}

export function defaultChoices({ modules = [], proxyModules = [], name } = {}) {
  const hasContent = modules.includes('content');
  return {
    identity: {
      providers: ['local'],
      permissionsSource: 'local',
      permissionsFormat: 'native',
      local: {
        hash: 'argon2id',
        argon2MemoryKiB: 19456,
        argon2TimeCost: 2,
        passwordMinLength: 12,
        maxFailedAttempts: 5,
        lockoutMinutes: 15,
      },
      oidc: {},
    },
    bffs: {
      ...Object.fromEntries(
        BUSINESS_BFFS.filter((m) => modules.includes(m)).map((m) => [m, { mode: 'db' }]),
      ),
      ...Object.fromEntries(proxyModules.map((m) => [m, proxyDefaults({ mode: 'proxy' })])),
    },
    audit: { own: true, guardian: false, relay: true },
    notifications: { content: hasContent, channels: hasContent ? ['inbox', 'email'] : [] },
    deploy: ['k8s'],
    observability: { otel: false },
    brand: { tokens: null, languages: ['es', 'en'], defaultLanguage: 'es' },
    cookie: { prefix: defaultCookiePrefix(name) },
  };
}

/** Completa un BFF `proxy` con los defaults recomendados. */
export function proxyDefaults(bff = {}) {
  const m2mMode = bff.m2m?.mode ?? 'client-credentials';
  const assertion = bff.m2m?.actorAssertion ?? {};
  return {
    ...bff,
    mode: 'proxy',
    m2m: {
      ...bff.m2m,
      mode: m2mMode,
      actorAssertion: {
        ...(assertion.enabled === undefined ? {} : { enabled: assertion.enabled }),
        alg: assertion.alg ?? 'EdDSA',
      },
    },
  };
}

const parseList = (value) =>
  Array.isArray(value)
    ? value
    : String(value ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

function coerce(value) {
  if (typeof value !== 'string') return value;
  if (value === 'true' || value === 'on') return true;
  if (value === 'false' || value === 'off') return false;
  if (value === 'null' || value === '') return null;
  return /^-?\d+$/.test(value) ? Number(value) : value;
}

const LIST_KEYS = new Set(['providers', 'channels', 'deploy', 'languages']);

/** `setPath(choices, 'bffs.crm-bff.m2m.mode', 'mtls')` -> copia con el valor cambiado (listas separadas por coma). */
export function setPath(choices, path, raw) {
  const keys = path.split('.');
  const last = keys[keys.length - 1];
  const value = LIST_KEYS.has(last) ? parseList(raw) : coerce(raw);
  const next = structuredClone(choices);
  let node = next;
  for (const key of keys.slice(0, -1)) {
    if (typeof node[key] !== 'object' || node[key] === null) node[key] = {};
    node = node[key];
  }
  node[last] = value;
  if (keys[0] === 'bffs' && keys[2] === 'mode' && value === 'proxy')
    next.bffs[keys[1]] = proxyDefaults(next.bffs[keys[1]]);
  return next;
}

// ---------------------------------------------------------------- artefactos

const SOURCE_ENV = {
  local: 'database',
  token: 'claims',
  endpoint: 'endpoint',
  mixed: 'claims,database',
};

/** Variables de auth-bff para las elecciones de identidad: { config: [[k, v]], secrets: [k] }. */
export function authEnv(choices) {
  const id = choices.identity;
  const config = [['AUTH_PROVIDERS', id.providers.join(',')]];
  const secrets = [];
  for (const p of id.providers) {
    const P = `AUTH_${p.toUpperCase()}_`;
    if (p === 'local') {
      config.push([`${P}TYPE`, 'local'], [`${P}PERMISSIONS_SOURCE`, 'database']);
      config.push(
        [`${P}PASSWORD_MIN_LENGTH`, id.local.passwordMinLength],
        [`${P}MAX_FAILED_ATTEMPTS`, id.local.maxFailedAttempts],
        [`${P}LOCKOUT_MINUTES`, id.local.lockoutMinutes],
      );
      config.push(
        ['ARGON2_MEMORY_KIB', id.local.argon2MemoryKiB],
        ['ARGON2_TIME_COST', id.local.argon2TimeCost],
      );
      continue;
    }
    if (p === 'guardian') config.push([`${P}PRESET`, 'guardian']);
    else config.push([`${P}TYPE`, 'oidc']);
    config.push(
      [`${P}ISSUER`, id.oidc?.[p]?.issuer ?? `https://${p}.example.test`],
      [`${P}CLIENT_ID`, id.oidc?.[p]?.clientId ?? `${p}-client`],
    );
    if (!(p === 'guardian' && id.permissionsSource === 'endpoint'))
      config.push([`${P}PERMISSIONS_SOURCE`, SOURCE_ENV[id.permissionsSource]]);
    secrets.push(`${P}CLIENT_SECRET`);
  }
  const map = permissionsMap(id);
  if (map) config.push(['PERMISSIONS_MAP', JSON.stringify(map)]);
  config.push(...cookieEnv(choices));
  config.push(...otelEnv(choices, 'auth-bff'));
  return { config, secrets };
}

/**
 * `PERMISSIONS_MAP` de auth-bff (o `undefined` si no hace falta): con fuente `token`/`mixed` siempre; con `endpoint`
 * solo si el formato no es `native`. Los formatos `colon`, `dot` y `scope` llevan `module` (lo exige el PermissionMapper).
 */
export function permissionsMap(id) {
  const source = id.permissionsSource;
  const format = id.permissionsFormat ?? 'native';
  const needed =
    ['token', 'mixed'].includes(source) || (MAPPED_SOURCES.includes(source) && format !== 'native');
  if (!needed) return undefined;
  return format === 'native' ? { format } : { format, module: id.permissionsModule };
}

/**
 * Completa `identity.permissionsModule` si el formato lo necesita y falta: el id del único BFF proxy (las pantallas de
 * `knx:crud --module <id>` piden `<id>:<recurso>.<accion>`) o, si no hay uno solo, el nombre de la instancia.
 */
export function withDefaultPermissionsModule(choices, name) {
  const id = choices.identity ?? {};
  const native = (id.permissionsFormat ?? 'native') === 'native';
  if (id.permissionsModule || native || !MAPPED_SOURCES.includes(id.permissionsSource))
    return choices;
  const proxies = Object.entries(choices.bffs ?? {})
    .filter(([, b]) => b.mode === 'proxy')
    .map(([m]) => m.replace(/-bff$/, ''));
  const module = proxies.length === 1 ? proxies[0] : name;
  return { ...choices, identity: { ...id, permissionsModule: module } };
}

/** Prefijo de cookies elegido (las instancias anteriores a `cookie.prefix` siguen con `knx`). */
export function cookiePrefixOf(choices) {
  return choices?.cookie?.prefix ?? DEFAULT_COOKIE_PREFIX;
}

/** `COOKIE_PREFIX` (bff-kit/auth-bff y el `config/env.js` del shell): `<prefix>_sid`, `<prefix>_csrf`. */
export function cookieEnv(choices) {
  return [['COOKIE_PREFIX', cookiePrefixOf(choices)]];
}

/** Variables administradas de un repo que no es auth-bff ni un BFF proxy (BFFs db y content): hoy solo las cookies. */
export function serviceEnv(choices, module) {
  return COOKIE_MODULES.includes(module) ? { config: cookieEnv(choices), secrets: [] } : undefined;
}

const ENV_JS_OPEN = /(window\.__[A-Z]+_ENV__\s*=\s*\{\n)/;

/** `public/config/env.js` del shell (valores de desarrollo) con `COOKIE_PREFIX` (reemplaza o agrega la clave). */
export function patchShellEnvJs(text, prefix) {
  const line = /^([ \t]*)COOKIE_PREFIX:[^\n]*$/m;
  if (line.test(text))
    return text.replace(line, (_m, indent) => `${indent}COOKIE_PREFIX: '${prefix}',`);
  return ENV_JS_OPEN.test(text)
    ? text.replace(ENV_JS_OPEN, `$1  COOKIE_PREFIX: '${prefix}',\n`)
    : text;
}

/**
 * Script del contenedor del shell (`docker/18-knx-config.envsh`): agrega `COOKIE_PREFIX` a las variables que vuelca en
 * `config/env.js` si su versión todavía no la incluye. Idempotente.
 */
export function patchShellEnvScript(text) {
  return text.replace(/(for \w+_name in )([^;\n]*)(; do)/, (match, head, names, tail) =>
    names.split(/\s+/).includes('COOKIE_PREFIX') ? match : `${head}${names} COOKIE_PREFIX${tail}`,
  );
}

/** Variables de OpenTelemetry (TelemetryModule de bff-kit) si `observability.otel` está activo. */
export function otelEnv(choices, serviceName) {
  if (!choices?.observability?.otel) return [];
  return [
    ['OTEL_ENABLED', 'true'],
    ['OTEL_EXPORTER_OTLP_ENDPOINT', 'http://otel-collector:4318'],
    ['OTEL_SERVICE_NAME', serviceName],
    ['NODE_OPTIONS', '--import @konnectere/bff-kit/telemetry/register'],
  ];
}

/** Variables del ProxyModule para un BFF `proxy`: { config, secrets } (más OTel si `choices` lo activa). */
export function proxyEnv(bff, choices, serviceName = 'bff') {
  const m = bff.m2m;
  const config = [
    ['PROXY_UPSTREAM_URL', bff.upstream ?? 'https://core.example.test'],
    ['PROXY_AUTH_MODE', m.mode],
  ];
  const secrets = [];
  if (m.mode === 'client-credentials' || m.mode === 'token-exchange') {
    config.push(
      ['M2M_TOKEN_URL', 'https://idp.example.test/oauth2/token'],
      ['M2M_CLIENT_ID', 'proxy-client'],
      ['M2M_AUDIENCE', 'core-api'],
      ['M2M_SCOPE', 'core:read core:write'],
    );
    secrets.push('M2M_CLIENT_SECRET');
  }
  if (m.mode === 'legacy-basic') {
    config.push(['M2M_BASIC_USER', 'proxy-client']);
    secrets.push('M2M_BASIC_PASSWORD');
  }
  if (m.mode === 'mtls') secrets.push('M2M_MTLS_CERT_FILE', 'M2M_MTLS_KEY_FILE');
  if (actorEnabled(m)) {
    config.push(
      ['PROXY_ACTOR_ASSERTION_ALG', m.actorAssertion.alg],
      ['PROXY_ACTOR_ASSERTION_AUDIENCE', 'core-api'],
    );
    secrets.push(
      m.actorAssertion.alg === 'HS256'
        ? 'PROXY_ACTOR_ASSERTION_SECRET'
        : 'PROXY_ACTOR_ASSERTION_PRIVATE_KEY',
    );
  }
  config.push(...cookieEnv(choices));
  config.push(...otelEnv(choices, serviceName));
  return { config, secrets };
}

const BLOCK_START = '# knx:config:start (generado por knx:new / knx:config; no editar a mano)';
const BLOCK_END = '# knx:config:end';

const OVERRIDDEN = '# (definida en el bloque knx:config) ';

/** Comenta, fuera del bloque, las variables que el bloque define (si no, quedarían duplicadas y ganaría la última). */
function neutralize(text, keys) {
  return text
    .split('\n')
    .map((line) => {
      const key = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)?.[1];
      return key && keys.has(key) ? `${OVERRIDDEN}${line}` : line;
    })
    .join('\n');
}

/**
 * Inserta o reemplaza el bloque administrado de un `.env.template` (idempotente). El resto del archivo (las variables base
 * del repo) se conserva; las que el bloque redefine quedan comentadas fuera de él.
 */
export function renderEnvTemplate(existing, { config, secrets }) {
  const body = [
    BLOCK_START,
    ...config.map(([k, v]) => `${k}=${v}`),
    '# Secretos: van en el Secret del despliegue, nunca en el repo.',
    ...secrets.map((k) => `${k}=`),
    BLOCK_END,
  ].join('\n');
  const keys = new Set([...config.map(([k]) => k), ...secrets]);
  const text = (existing ?? '').replaceAll('\r\n', '\n');
  const a = text.indexOf(BLOCK_START);
  const b = text.indexOf(BLOCK_END);
  if (a !== -1 && b > a) {
    const before = neutralize(text.slice(0, a), keys);
    const after = neutralize(text.slice(b + BLOCK_END.length), keys);
    return `${before}${body}${after}`;
  }
  const rest = neutralize(text, keys);
  return `${rest}${rest && !rest.endsWith('\n') ? '\n' : ''}${body}\n`;
}

/** Reemplaza (o agrega) las claves no sensibles en el `data:` de un ConfigMap. */
export function patchConfigMap(text, entries) {
  let out = text;
  for (const [key, value] of entries) {
    const line = new RegExp(`^(\\s*)${key}:.*$`, 'm');
    const rendered = `${key}: '${String(value).replaceAll("'", "''")}'`;
    out = line.test(out)
      ? out.replace(line, (_m, indent) => `${indent}${rendered}`)
      : `${out.trimEnd()}\n  ${rendered}\n`;
  }
  return out;
}

const SHELL_ENV_SCRIPT = /^docker\/\d+-[a-z0-9]+-config\.envsh$/;

/**
 * Archivos administrados de un repo según las elecciones (los que reescriben knx:new y knx:config): `.env.template` y
 * ConfigMap de cada BFF (auth-bff, proxy, db y content: `COOKIE_PREFIX` y lo propio del modo), y en el shell el
 * ConfigMap, `public/config/env.js` y el script del contenedor que publica `COOKIE_PREFIX` en `config/env.js`.
 * `read(rel)` devuelve el texto actual o `undefined`; `list()` las rutas del repo. Devuelve `[{ rel, content }]`.
 */
export function managedFiles(module, choices, { read, list = () => [] }) {
  if (module === 'shell') return shellFiles(choices, { read, list });
  const bff = choices.bffs?.[module];
  const env = moduleEnv(module, bff, choices);
  if (!env) return [];
  // El .env.template conserva sus variables base (DATABASE_URL, REDIS_URL, SESSION_*...): solo cambia el bloque administrado.
  const out = [
    { rel: '.env.template', content: renderEnvTemplate(read('.env.template') ?? '', env) },
  ];
  const map = read('k8s/base/configmap.yaml');
  if (map !== undefined) {
    const entries =
      module === 'auth-bff'
        ? env.config.filter(([k]) => k !== 'PERMISSIONS_MAP')
        : cookieEnv(choices);
    out.push({ rel: 'k8s/base/configmap.yaml', content: patchConfigMap(map, entries) });
  }
  return out;
}

/** Variables administradas de un repo de BFF: auth-bff, proxy o servicio (db/content). */
function moduleEnv(module, bff, choices) {
  if (module === 'auth-bff') return authEnv(choices);
  if (bff?.mode === 'proxy') return proxyEnv(bff, choices, module);
  return serviceEnv(choices, module);
}

/** Shell: ConfigMap, `public/config/env.js` y el script del contenedor que genera `config/env.js`. */
function shellFiles(choices, { read, list }) {
  const out = [];
  const map = read('k8s/base/configmap.yaml');
  if (map !== undefined)
    out.push({ rel: 'k8s/base/configmap.yaml', content: patchConfigMap(map, cookieEnv(choices)) });
  const envJs = read('public/config/env.js');
  if (envJs !== undefined)
    out.push({
      rel: 'public/config/env.js',
      content: patchShellEnvJs(envJs, cookiePrefixOf(choices)),
    });
  for (const rel of list().filter((r) => SHELL_ENV_SCRIPT.test(r))) {
    const text = read(rel);
    if (text !== undefined) out.push({ rel, content: patchShellEnvScript(text) });
  }
  return out;
}

function permissionsRow(id) {
  const map = permissionsMap(id);
  if (!map) return id.permissionsSource;
  return `${id.permissionsSource} (formato ${map.format}${map.module ? `, módulo ${map.module}` : ''})`;
}

/** Documento "Decisiones de instalación" del proyecto. */
export function renderDecisions(choices, { name, mode }) {
  const id = choices.identity;
  const rows = [
    ['Proveedores de identidad', id.providers.join(', ')],
    ['Fuente de permisos', permissionsRow(id)],
    ...Object.entries(choices.bffs).map(([m, b]) => [
      `BFF ${m}`,
      b.mode === 'proxy'
        ? `proxy -> ${b.upstream ?? '(upstream sin definir)'}, M2M ${b.m2m.mode}${actorEnabled(b.m2m) ? `, aserción del actor ${b.m2m.actorAssertion.alg}` : ''}`
        : 'db (Prisma propio)',
    ]),
    [
      'Auditoría',
      [choices.audit.own && 'propia', choices.audit.guardian && 'guardian']
        .filter(Boolean)
        .join(' + ') + (choices.audit.relay ? ', relay central' : ''),
    ],
    [
      'Notificaciones',
      choices.notifications.content
        ? `content: ${choices.notifications.channels.join(', ') || 'sin canales'}`
        : 'sin content',
    ],
    ['Despliegue', choices.deploy.join(' + ')],
    ['OpenTelemetry', choices.observability.otel ? 'activo' : 'apagado'],
    [
      'Prefijo de cookies',
      `${cookiePrefixOf(choices)} (${cookiePrefixOf(choices)}_sid, ${cookiePrefixOf(choices)}_csrf)`,
    ],
    [
      'Marca',
      `${choices.brand.tokens ? 'tokens importados (ruta en platform.config.json, brand.tokens)' : 'marca por defecto'}; idiomas ${choices.brand.languages.join(', ')} (default ${choices.brand.defaultLanguage})`,
    ],
  ];
  return `# Decisiones de instalación de ${name}

Generado por \`pnpm knx:new\` (modo ${mode}). Se cambia con \`pnpm knx:config <clave> <valor>\`, que reescribe
\`platform.config.json\`, el bloque administrado de \`.env.template\` y este documento de forma idempotente.

| Decisión | Elegido |
| -------- | ------- |
${rows.map(([k, v]) => `| ${k} | ${v} |`).join('\n')}

Ejemplos: \`pnpm knx:config identity.providers local,guardian\`, \`pnpm knx:config bffs.crm-bff.m2m.mode client-credentials\`,
\`pnpm knx:config deploy k8s,allinone\`, \`pnpm knx:config cookie.prefix acme\`.
`;
}
