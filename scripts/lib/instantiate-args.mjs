// Argumentos y opciones de `knx:new`: flags, elecciones del wizard y validación.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  ORIGINAL_BRAND as BRAND,
  ORIGINAL_OWNER as OWNER,
  DEFAULT_CONFIG,
  resolveConfig,
} from '../mfe/config.mjs';
import {
  defaultChoices,
  detectAvailability,
  setPath,
  validateChoices,
  withDefaultPermissionsModule,
} from './choices.mjs';
import {
  APP_MODULES,
  LIB_MODULES,
  NAME_RE,
  PLATFORM_ROOT,
  isProxyOnly,
  isWebOnly,
} from './instantiate-constants.mjs';

// ---------------------------------------------------------------- argumentos

const VALUE_FLAGS = {
  '--name': 'name',
  '--display': 'display',
  '--owner': 'owner',
  '--scope': 'scope',
  '--dest': 'dest',
  '--modules': 'modules',
  '--mode': 'mode',
  '--registry': 'registry',
  '--image-registry': 'imageRegistry',
  '--source': 'source',
  '--tech-prefix': 'techPrefix',
  '--add-proxy-bff': 'addProxyBff',
  '--add-web': 'addWeb',
  '--upstream': 'upstream',
};
/** Flags de elecciones (1bis): cada uno se traduce a rutas de `choices` (ver `choicesFromArgs`). Repetibles: `--bff a=db --bff b=proxy`. */
const CHOICE_FLAGS = {
  '--identity': 'identity',
  '--permissions-source': 'permissionsSource',
  '--permissions-format': 'permissionsFormat',
  '--permissions-module': 'permissionsModule',
  '--audit': 'audit',
  '--audit-relay': 'auditRelay',
  '--notifications': 'notifications',
  '--deploy': 'deploy',
  '--otel': 'otel',
  '--brand-tokens': 'brandTokens',
  '--languages': 'languages',
  '--default-language': 'defaultLanguage',
  '--cookie-prefix': 'cookiePrefix',
};
const REPEATABLE_FLAGS = {
  '--bff': 'bff',
  '--upstream-url': 'upstreamUrl',
  '--openapi': 'openapi',
  '--m2m': 'm2m',
  '--actor-assertion': 'actorAssertion',
  '--actor-alg': 'actorAlg',
  '--set': 'set',
};
const BOOL_FLAGS = {
  '--dry-run': 'dryRun',
  '--force': 'force',
  '--strict': 'strict',
  '--no-git': 'noGit',
  '--yes': 'yes',
  '--allow-pending': 'allowPending',
};

function takeValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} requiere un valor`);
  return value;
}

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const key = REPEATABLE_FLAGS[arg] ?? CHOICE_FLAGS[arg] ?? VALUE_FLAGS[arg];
    if (BOOL_FLAGS[arg]) args[BOOL_FLAGS[arg]] = true;
    else if (key === undefined) throw new Error(`argumento desconocido: ${arg}`);
    else {
      const value = takeValue(argv, i, arg);
      i += 1;
      if (REPEATABLE_FLAGS[arg]) (args[key] ??= []).push(value);
      else args[key] = value;
    }
  }
  return args;
}

const onOff = (v) => ['on', 'true', 'yes', 'si'].includes(String(v).toLowerCase());

function perModule(list = [], flag) {
  return list.map((item) => {
    const i = item.indexOf('=');
    if (i <= 0) throw new Error(`${flag} espera <modulo>=<valor>: '${item}'`);
    return [item.slice(0, i), item.slice(i + 1)];
  });
}

/** Flags por BFF proxy (`--upstream-url`, `--openapi`, `--m2m`, `--actor-alg`, `--actor-assertion`) sobre unas elecciones. */
export function applyProxyFlags(choices, args) {
  let c = choices;
  const proxied = (m) => c.bffs[m]?.mode === 'proxy';
  const onProxy = (flag, list, path, map = (v) => v) => {
    for (const [m, v] of perModule(list, flag)) {
      if (!proxied(m)) throw new Error(`${flag} ${m}: el BFF no es proxy (usar --bff ${m}=proxy)`);
      c = setPath(c, `bffs.${m}.${path}`, map(v));
    }
  };
  onProxy('--upstream-url', args.upstreamUrl, 'upstream');
  onProxy('--openapi', args.openapi, 'openapi');
  onProxy('--m2m', args.m2m, 'm2m.mode');
  onProxy('--actor-alg', args.actorAlg, 'm2m.actorAssertion.alg');
  onProxy('--actor-assertion', args.actorAssertion, 'm2m.actorAssertion.enabled', (v) =>
    String(onOff(v)),
  );
  return c;
}

/** Aplica los flags de elecciones sobre los defaults. */
export function choicesFromArgs(args, modules, proxyModules = []) {
  let c = defaultChoices({ modules, proxyModules, name: args.name });
  const set = (path, value) => {
    c = setPath(c, path, value);
  };
  const direct = [
    ['identity', 'identity.providers'],
    ['permissionsSource', 'identity.permissionsSource'],
    ['permissionsFormat', 'identity.permissionsFormat'],
    ['permissionsModule', 'identity.permissionsModule'],
    ['deploy', 'deploy'],
    ['brandTokens', 'brand.tokens'],
    ['languages', 'brand.languages'],
    ['defaultLanguage', 'brand.defaultLanguage'],
    ['cookiePrefix', 'cookie.prefix'],
  ];
  for (const [flag, path] of direct) if (args[flag] !== undefined) set(path, args[flag]);
  if (args.audit !== undefined) {
    const list = args.audit.split(',');
    set('audit.own', String(list.includes('own')));
    set('audit.guardian', String(list.includes('guardian')));
  }
  if (args.auditRelay !== undefined) set('audit.relay', String(onOff(args.auditRelay)));
  if (args.otel !== undefined) set('observability.otel', String(onOff(args.otel)));
  if (args.notifications !== undefined) {
    const none = args.notifications === 'none';
    set('notifications.content', String(!none));
    set('notifications.channels', none ? '' : args.notifications);
  }
  for (const [m, v] of perModule(args.bff, '--bff')) set(`bffs.${m}.mode`, v);
  c = applyProxyFlags(c, args);
  for (const item of args.set ?? []) {
    const [path, value] = perModule([item], '--set')[0];
    set(path, value);
  }
  return withDefaultPermissionsModule(c, args.name);
}

function checkIdentityArgs({ name, owner, dest, scope, mode, techPrefix }) {
  if (!name || !owner || !dest) throw new Error('requeridos: --name, --owner y --dest');
  if (!NAME_RE.test(name))
    throw new Error(`--name inválido: '${name}' (minúsculas, números y guiones)`);
  if (new RegExp(`${BRAND}|${OWNER}`).test(`${name}${owner}${scope ?? ''}`)) {
    throw new Error(
      'el nombre, el owner y el scope no pueden contener el nombre del ecosistema original',
    );
  }
  if (!['consume', 'fork'].includes(mode))
    throw new Error(`--mode inválido: '${mode}' (consume|fork)`);
  if (techPrefix && mode !== 'fork') throw new Error('--tech-prefix requiere --mode fork');
  if (techPrefix && !/^[a-z][a-z0-9]{1,7}$/.test(techPrefix)) {
    throw new Error(`--tech-prefix inválido: '${techPrefix}' (2 a 8 letras/números)`);
  }
}

/** Módulos pedidos: `{ apps, proxyOnly, selected, modules }` (en fork se suman las librerías). */
function parseModules(args, mode) {
  const requested = (args.modules ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  if (requested.length === 0) throw new Error('--modules requiere al menos un módulo');
  const unknown = requested.filter(
    (m) => !APP_MODULES[m] && !LIB_MODULES.includes(m) && !isProxyOnly(m) && !isWebOnly(m),
  );
  if (unknown.length > 0) {
    const valid = [...Object.keys(APP_MODULES), ...LIB_MODULES].join(', ');
    throw new Error(
      `módulo(s) desconocido(s): ${unknown.join(', ')} (válidos: ${valid}, un <id>-bff nuevo, que se genera como BFF proxy, o un <id>-web nuevo, que se genera como MFE vacío)`,
    );
  }
  const libs = requested.filter((m) => LIB_MODULES.includes(m));
  if (mode === 'consume' && libs.length > 0) {
    throw new Error(
      `${libs.join(', ')} son librerías del upstream: solo se copian con --mode fork`,
    );
  }
  const apps = requested.filter((m) => APP_MODULES[m]);
  const proxyOnly = requested.filter(isProxyOnly);
  const webOnly = requested.filter(isWebOnly);
  const selected = [...apps, ...proxyOnly, ...webOnly];
  return {
    proxyOnly,
    selected,
    modules: mode === 'fork' ? [...new Set([...selected, ...LIB_MODULES])] : selected,
  };
}

function identityConfig(args, mode, platformRoot) {
  const { name, owner } = args;
  const scope = args.scope ?? `@${name}`;
  return resolveConfig({
    name,
    displayName: args.display ?? name.charAt(0).toUpperCase() + name.slice(1),
    scope,
    owner,
    packagePrefix: `${name}-`,
    aliasScope: scope,
    registry: args.registry ?? DEFAULT_CONFIG.registry,
    imageRegistry: args.imageRegistry ?? `ghcr.io/${owner}`,
    upstream: mode === 'fork' ? null : { version: upstreamVersion(platformRoot) },
  });
}

const isUrl = (text) => /^https?:\/\//i.test(String(text));

/**
 * Rutas de insumos (`brand.tokens`, `bffs.<id>.openapi`) dadas relativas al directorio actual → absolutas. Al guardar,
 * `platform.config.json` las lleva relativas al repo (ver `portableChoices`); las URLs no cambian.
 */
export function absoluteInputs(choices, base = process.cwd()) {
  const next = structuredClone(choices);
  if (next.brand?.tokens && !isUrl(next.brand.tokens))
    next.brand.tokens = resolve(base, next.brand.tokens);
  for (const bff of Object.values(next.bffs ?? {})) {
    if (bff.openapi && !isUrl(bff.openapi)) bff.openapi = resolve(base, bff.openapi);
  }
  return next;
}

/** Valida y completa las opciones. Devuelve `{ config, modules, mode, ... }`. */
export function resolveOptions(args, { platformRoot = PLATFORM_ROOT } = {}) {
  const mode = args.mode ?? 'consume';
  checkIdentityArgs({ ...args, mode });
  const { proxyOnly, selected, modules } = parseModules(args, mode);
  const choices = absoluteInputs(choicesFromArgs(args, selected, proxyOnly));
  const source = args.source ? resolve(args.source) : dirname(platformRoot);
  const verdict = validateChoices(choices, {
    modules: selected,
    available: args.available ?? detectAvailability({ platformRoot, source }),
    allowPending: Boolean(args.allowPending),
  });
  if (verdict.errors.length > 0)
    throw new Error(`elecciones inválidas:\n  - ${verdict.errors.join('\n  - ')}`);
  return {
    config: identityConfig(args, mode, platformRoot),
    mode,
    modules,
    selected,
    dest: resolve(args.dest),
    source,
    techPrefix: args.techPrefix,
    choices,
    warnings: verdict.warnings,
    pending: verdict.pending,
    strict: Boolean(args.strict),
    force: Boolean(args.force),
    dryRun: Boolean(args.dryRun),
    git: !args.noGit,
    upstreamVersion: upstreamVersion(platformRoot),
  };
}

function upstreamVersion(platformRoot) {
  try {
    const pkg = JSON.parse(
      readFileSync(join(platformRoot, 'packages/bff-kit/package.json'), 'utf8'),
    );
    return pkg.version;
  } catch {
    return undefined;
  }
}
