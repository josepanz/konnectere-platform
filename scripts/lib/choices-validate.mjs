// Validación de las elecciones de instalación. Acumula errores, avisos y piezas pendientes (que todavía no existen).
import { existsSync } from 'node:fs';
import {
  ACTOR_ALGS,
  BUSINESS_BFFS,
  CHANNELS,
  COOKIE_PREFIX,
  DB_ONLY,
  DEPLOYS,
  LANGUAGES,
  M2M_MODES,
  MAPPED_SOURCES,
  NO_ACTOR_ASSERTION,
  OIDC_PROVIDERS,
  PENDING_PIECES,
  PERMISSION_FORMATS,
  PERMISSION_MODULE,
  PERMISSION_SOURCES,
  PROVIDERS,
  PROXY_MODULE,
  actorEnabled,
} from './choices-constants.mjs';

const isUrl = (text) => {
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol);
  } catch {
    return false;
  }
};

/** Resultado acumulado de una validación. */
class Verdict {
  errors = [];
  warnings = [];
  pending = [];

  /** Agrega un error si `bad` es verdadero. */
  fail(bad, message) {
    if (bad) this.errors.push(message);
  }

  /** La pieza `piece` debe existir: si no, error (o pendiente registrado con `--allow-pending`). */
  need(piece, why, ctx) {
    if (ctx.available?.[piece]) return;
    const message = `${why}, pero todavía no existe: ${PENDING_PIECES[piece]}`;
    if (ctx.allowPending) {
      this.pending.push(piece);
      this.warnings.push(`${message} (queda registrado, --allow-pending)`);
    } else this.errors.push(`${message} (usar --allow-pending para dejarlo registrado)`);
  }
}

const atLeast = (value, min) => value >= min;

function checkLocal(local = {}, v) {
  v.fail(
    local.hash !== 'argon2id',
    `identity.local.hash '${local.hash}' no soportado: auth-bff usa argon2id`,
  );
  v.fail(!atLeast(local.argon2MemoryKiB, 1024), 'identity.local.argon2MemoryKiB debe ser >= 1024');
  v.fail(!atLeast(local.argon2TimeCost, 1), 'identity.local.argon2TimeCost debe ser >= 1');
  v.fail(!atLeast(local.passwordMinLength, 8), 'identity.local.passwordMinLength debe ser >= 8');
  const lock = atLeast(local.maxFailedAttempts, 1) && atLeast(local.lockoutMinutes, 1);
  v.fail(!lock, 'identity.local: maxFailedAttempts y lockoutMinutes deben ser >= 1');
}

function checkProviders(providers, v) {
  v.fail(providers.length === 0, 'identity.providers: elegir al menos un proveedor');
  for (const p of providers) {
    v.fail(
      !PROVIDERS.includes(p),
      `identity.providers: proveedor desconocido '${p}' (${PROVIDERS.join('|')})`,
    );
  }
  v.fail(
    new Set(providers).size !== providers.length,
    'identity.providers: hay proveedores repetidos',
  );
}

function checkPermissions(id, providers, v) {
  const source = id.permissionsSource;
  v.fail(
    !PERMISSION_SOURCES.includes(source),
    `identity.permissionsSource inválida: '${source}' (${PERMISSION_SOURCES.join('|')})`,
  );
  const needsOidc = ['token', 'endpoint', 'mixed'].includes(source);
  v.fail(
    needsOidc && !providers.some((p) => OIDC_PROVIDERS.includes(p)),
    `identity.permissionsSource '${source}' requiere un proveedor OIDC además de local (solo hay ${providers.join(', ') || 'ninguno'})`,
  );
  const mapped = MAPPED_SOURCES.includes(source);
  const format = id.permissionsFormat ?? 'native';
  v.fail(
    mapped && !PERMISSION_FORMATS.includes(format),
    `identity.permissionsFormat inválido: '${format}' (${PERMISSION_FORMATS.join('|')})`,
  );
  const module = id.permissionsModule;
  v.fail(
    mapped && format !== 'native' && !PERMISSION_MODULE.test(String(module ?? '')),
    `identity.permissionsModule ${module ? `inválido: '${module}'` : 'requerido'}: el formato '${format}' traduce a <modulo>:<recurso>.<accion> (minúsculas, números y guiones; p. ej. --permissions-module orders)`,
  );
}

function checkIdentity(id, ctx, v) {
  const providers = id.providers ?? [];
  checkProviders(providers, v);
  v.fail(
    !ctx.modules.includes('auth-bff'),
    'identity requiere el módulo auth-bff (agregarlo a --modules)',
  );
  checkPermissions(id, providers, v);
  if (providers.includes('local')) {
    checkLocal(id.local, v);
    if (!ctx.modules.includes('content')) {
      v.warnings.push(
        'identity: local sin content: el reset de contraseña usa NOTIFIER=log (no sirve en production)',
      );
    }
  }
  if (providers.includes('guardian'))
    v.need('guardian', 'identity.providers incluye guardian', ctx);
}

function checkUpstream(at, bff, ctx, v) {
  if (!bff.upstream)
    v.warnings.push(`${at}.upstream sin definir: configurarlo después (PROXY_UPSTREAM_URL)`);
  else v.fail(!isUrl(bff.upstream), `${at}.upstream no es una URL http(s): '${bff.upstream}'`);
  if (!bff.openapi) return;
  v.fail(
    !isUrl(bff.openapi) && !ctx.exists(bff.openapi),
    `${at}.openapi no es una URL ni un archivo existente`,
  );
  v.need('crud', `${at}.openapi encadena knx:crud`, ctx);
}

function checkActorAssertion(at, m2m, v) {
  const enabled = actorEnabled(m2m);
  const exempt = NO_ACTOR_ASSERTION.has(m2m.mode);
  v.fail(
    exempt && enabled,
    `${at}.m2m.actorAssertion no aplica con ${m2m.mode}: el core ya recibe al usuario en el token`,
  );
  if (!exempt && !enabled) {
    v.warnings.push(
      `${at}: sin aserción firmada del actor el core no puede verificar quién opera (cualquier portador de la credencial podría suplantar)`,
    );
  }
  const alg = m2m.actorAssertion?.alg;
  v.fail(
    enabled && !ACTOR_ALGS.includes(alg),
    `${at}.m2m.actorAssertion.alg inválido: '${alg}' (${ACTOR_ALGS.join('|')})`,
  );
}

function checkM2m(at, m2m, providers, v) {
  if (!M2M_MODES.includes(m2m.mode)) {
    v.errors.push(`${at}.m2m.mode inválido: '${m2m.mode}' (${M2M_MODES.join('|')})`);
    return;
  }
  const userToken = NO_ACTOR_ASSERTION.has(m2m.mode);
  v.fail(
    userToken && !providers.some((p) => OIDC_PROVIDERS.includes(p)),
    `${at}.m2m.mode '${m2m.mode}' requiere un proveedor OIDC (el token es del IdP): con solo local no hay token que reenviar`,
  );
  if (m2m.mode === 'legacy-basic') {
    v.warnings.push(
      `${at}: legacy-basic es solo compatibilidad (credencial estática compartida); preferir client-credentials`,
    );
  }
  checkActorAssertion(at, m2m, v);
}

function checkProxy({ module, bff, providers }, ctx, v) {
  const at = `bffs.${module}`;
  v.need('proxy', `${at} usa proxy`, ctx);
  checkUpstream(at, bff, ctx, v);
  checkM2m(at, bff.m2m ?? {}, providers, v);
}

function checkBffs(choices, ctx, v) {
  const providers = choices.identity?.providers ?? [];
  for (const [module, bff] of Object.entries(choices.bffs ?? {})) {
    const known = BUSINESS_BFFS.includes(module) || PROXY_MODULE.test(module);
    v.fail(
      !known,
      `bffs.${module}: no es un BFF de negocio (${BUSINESS_BFFS.join(', ')} o un <id>-bff proxy)`,
    );
    v.fail(
      known && !ctx.modules.includes(module),
      `bffs.${module}: el módulo no está seleccionado`,
    );
    if (!['db', 'proxy'].includes(bff.mode))
      v.errors.push(`bffs.${module}.mode inválido: '${bff.mode}' (db|proxy)`);
    else if (bff.mode === 'proxy' && DB_ONLY.has(module))
      v.errors.push(`bffs.${module}: necesita su base propia (db), no puede ser proxy`);
    else if (bff.mode === 'proxy') checkProxy({ module, bff, providers }, ctx, v);
  }
}

function checkNotifications(n = {}, ctx, v) {
  const channels = n.channels ?? [];
  v.fail(
    Boolean(n.content) && !ctx.modules.includes('content'),
    'notifications.content requiere el módulo content',
  );
  v.fail(
    !n.content && channels.length > 0,
    'notifications.channels requiere notifications.content',
  );
  for (const ch of channels)
    v.fail(
      !CHANNELS.includes(ch),
      `notifications.channels: canal desconocido '${ch}' (${CHANNELS.join('|')})`,
    );
  v.fail(
    channels.includes('fcm') && !channels.includes('push'),
    'notifications.channels: fcm requiere push',
  );
}

function checkDeploy(deploy = [], ctx, v) {
  v.fail(deploy.length === 0, 'deploy: elegir k8s y/o allinone');
  for (const d of deploy)
    v.fail(!DEPLOYS.includes(d), `deploy: valor desconocido '${d}' (${DEPLOYS.join('|')})`);
  if (deploy.includes('allinone')) v.need('allinone', 'deploy incluye allinone', ctx);
}

function checkBrand(brand = {}, ctx, v) {
  v.fail(
    Boolean(brand.tokens) && !ctx.exists(brand.tokens),
    `brand.tokens: no existe el archivo '${brand.tokens}'`,
  );
  const langs = brand.languages ?? [];
  if (langs.length === 0 || langs.some((l) => !LANGUAGES.includes(l)))
    v.errors.push(`brand.languages inválido (${LANGUAGES.join('|')})`);
  else
    v.fail(
      !langs.includes(brand.defaultLanguage),
      'brand.defaultLanguage debe estar entre brand.languages',
    );
}

/** Valida las elecciones. `ctx`: { modules, available, allowPending, exists }. Devuelve { errors, warnings, pending }. */
export function validateChoices(choices, ctx) {
  const v = new Verdict();
  const c = { exists: existsSync, ...ctx };
  checkIdentity(choices.identity ?? {}, c, v);
  checkBffs(choices, c, v);
  const audit = choices.audit ?? {};
  v.fail(!audit.own && !audit.guardian, 'audit: elegir auditoría propia y/o guardian');
  if (audit.guardian) v.need('guardian', 'audit.guardian usa guardian como fuente externa', c);
  checkNotifications(choices.notifications, c, v);
  checkDeploy(choices.deploy, c, v);
  if (choices.observability?.otel) v.need('otel', 'observability.otel está activo', c);
  checkBrand(choices.brand, c, v);
  const prefix = choices.cookie?.prefix;
  v.fail(
    prefix !== undefined && (typeof prefix !== 'string' || !COOKIE_PREFIX.test(prefix)),
    `cookie.prefix inválido: '${prefix}' (minúscula inicial y 2 a 16 letras/números, p. ej. acme)`,
  );
  return { errors: v.errors, warnings: v.warnings, pending: v.pending };
}
