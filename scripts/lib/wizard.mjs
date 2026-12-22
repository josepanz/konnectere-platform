// Wizard interactivo de `knx:new`: completa los argumentos que faltan haciendo preguntas con defaults recomendados.
// `ask(pregunta, porDefecto)` es inyectable (los tests lo reemplazan por respuestas fijas). Devuelve argumentos con la
// misma forma que los flags, así la validación y la generación son las mismas que en modo no interactivo.
import { createInterface } from 'node:readline/promises';
import {
  ACTOR_ALGS,
  BUSINESS_BFFS,
  CHANNELS,
  DEPLOYS,
  LANGUAGES,
  M2M_MODES,
  MAPPED_SOURCES,
  PERMISSION_FORMATS,
  defaultCookiePrefix,
  PERMISSION_SOURCES,
  PROVIDERS,
} from './choices.mjs';

const DEFAULT_MODULES = 'shell,auth-bff,admin-bff,admin-web,content,content-web';
const list = (text) => text.split(',').map((m) => m.trim());
/** `<id>-bff` que no es un repo del ecosistema: nace como BFF proxy. */
const isNewBff = (m) =>
  /^[a-z][a-z0-9]*-bff$/.test(m) && !BUSINESS_BFFS.includes(m) && m !== 'auth-bff';
const yes = (v) => ['s', 'si', 'sí', 'y', 'yes', 'on', 'true'].includes(String(v).toLowerCase());

/** `ask` real sobre stdin/stdout. Devuelve `{ ask, close }`. */
export function readlineAsk() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return {
    ask: async (question, def) => {
      const prompt = def === undefined ? `${question}: ` : `${question} [${def}]: `;
      const answer = (await rl.question(prompt)).trim();
      return answer === '' ? (def ?? '') : answer;
    },
    close: () => rl.close(),
  };
}

/** Pregunta solo lo que `out[key]` todavía no tiene. */
const filler = (out, ask) => async (key, question, def) => {
  if (out[key] === undefined) out[key] = await ask(question, def);
};

async function askProject(out, fill) {
  await fill('name', 'Nombre del sistema (ej. acme)');
  const capital = out.name ? out.name.charAt(0).toUpperCase() + out.name.slice(1) : undefined;
  await fill('display', 'Nombre para mostrar', capital);
  await fill('owner', 'Owner en GitHub (usuario u organización)');
  await fill('scope', 'Scope npm', `@${out.name}`);
  await fill('dest', 'Carpeta destino', `../${out.name}`);
  await fill(
    'mode',
    'Modo (consume = usa las librerías del upstream; fork = copia también las librerías)',
    'consume',
  );
  await fill('modules', 'Módulos (separados por coma)', DEFAULT_MODULES);
}

async function askIdentity(out, fill) {
  await fill(
    'identity',
    `Identidad: proveedores (${PROVIDERS.join('|')}), separados por coma`,
    'local',
  );
  const oidc = list(out.identity).some((p) => p !== 'local');
  await fill(
    'permissionsSource',
    `Fuente de permisos (${PERMISSION_SOURCES.join('|')})`,
    oidc ? 'token' : 'local',
  );
  if (!MAPPED_SOURCES.includes(out.permissionsSource)) return;
  await fill(
    'permissionsFormat',
    `Formato de permisos del IdP (${PERMISSION_FORMATS.join('|')})`,
    list(out.identity).includes('guardian') ? 'colon' : 'native',
  );
  if (out.permissionsFormat === 'native') return;
  const proxies = list(out.modules ?? '').filter(isNewBff);
  await fill(
    'permissionsModule',
    'Módulo de los permisos traducidos (<modulo>:<recurso>.<accion>; el --module de knx:crud)',
    proxies.length === 1 ? proxies[0].replace(/-bff$/, '') : out.name,
  );
}

const has = (flagList, module) => (flagList ?? []).some((i) => i.startsWith(`${module}=`));
const add = (out, key, module, value) => {
  out[key] = [...(out[key] ?? []), `${module}=${value}`];
};

async function askProxy(out, ask, module) {
  if (!has(out.upstreamUrl, module)) {
    const url = await ask(`${module}: URL del upstream (vacío = configurar después)`, '');
    if (url) add(out, 'upstreamUrl', module, url);
  }
  if (!has(out.openapi, module)) {
    const url = await ask(
      `${module}: URL o archivo del OpenAPI para generar pantallas con knx:crud (vacío = ninguno)`,
      '',
    );
    if (url) add(out, 'openapi', module, url);
  }
  if (!has(out.m2m, module))
    add(
      out,
      'm2m',
      module,
      await ask(`${module}: modo M2M (${M2M_MODES.join('|')})`, 'client-credentials'),
    );
  if (!has(out.actorAlg, module) && !has(out.actorAssertion, module)) {
    add(
      out,
      'actorAlg',
      module,
      await ask(
        `${module}: algoritmo de la aserción firmada del actor (${ACTOR_ALGS.join('|')})`,
        'EdDSA',
      ),
    );
  }
}

async function askBffs(out, ask, modules) {
  for (const module of BUSINESS_BFFS.filter((m) => modules.includes(m))) {
    if (!has(out.bff, module))
      add(
        out,
        'bff',
        module,
        await ask(`${module}: db (Prisma propio) o proxy (a una API existente)`, 'db'),
      );
    const mode = out.bff.find((b) => b.startsWith(`${module}=`)).slice(module.length + 1);
    if (mode === 'proxy') await askProxy(out, ask, module);
  }
  // Los <id>-bff nuevos nacen como proxy: se preguntan sus datos igual.
  for (const module of modules.filter(isNewBff)) {
    await askProxy(out, ask, module);
    const web = module.replace(/-bff$/, '-web');
    if (list(out.modules).includes(web)) continue;
    if (yes(await ask(`${module}: crear el MFE ${web} vacío (listo para knx:crud) (s/n)`, 's')))
      out.modules = `${out.modules},${web}`;
  }
}

async function askPlatform(out, ask, fill, modules) {
  await fill('audit', 'Auditoría (own, guardian o own,guardian)', 'own');
  if (modules.includes('content'))
    await fill(
      'notifications',
      `Notificaciones: canales (${CHANNELS.join('|')}) o none`,
      'inbox,email',
    );
  else out.notifications ??= 'none';
  await fill('deploy', `Despliegue (${DEPLOYS.join('|')}), separados por coma`, 'k8s');
  if (out.otel === undefined) out.otel = yes(await ask('OpenTelemetry (s/n)', 'n')) ? 'on' : 'off';
  await fill('brandTokens', 'Ruta al tokens.json de marca (vacío = marca por defecto)', '');
  if (out.brandTokens === '') delete out.brandTokens;
  await fill('languages', `Idiomas (${LANGUAGES.join('|')})`, 'es,en');
  await fill('defaultLanguage', 'Idioma por defecto', out.languages.split(',')[0]);
  await fill(
    'cookiePrefix',
    'Prefijo de cookies (COOKIE_PREFIX: <prefijo>_sid, <prefijo>_csrf)',
    defaultCookiePrefix(out.name),
  );
}

/** Completa `args` preguntando lo que falta. Los flags ya pasados no se vuelven a preguntar. */
export async function runWizard(args, ask) {
  const out = { ...args };
  const fill = filler(out, ask);
  await askProject(out, fill);
  const modules = list(out.modules);
  await askIdentity(out, fill);
  await askBffs(out, ask, modules);
  await askPlatform(out, ask, fill, modules);
  return out;
}
