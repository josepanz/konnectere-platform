import { describe, expect, it } from 'vitest';
import { choicesFromArgs, parseArgs, resolveOptions } from '../instantiate.mjs';
import {
  authEnv,
  defaultChoices,
  detectAvailability,
  patchConfigMap,
  proxyDefaults,
  proxyEnv,
  renderDecisions,
  renderEnvTemplate,
  setPath,
  validateChoices,
} from './choices.mjs';
import { runWizard } from './wizard.mjs';

const MODULES = ['shell', 'auth-bff', 'admin-bff', 'crm-bff', 'content', 'crm-web'];
const ALL = { guardian: true, allinone: true, crud: true, otel: true, proxy: true };
const NONE = { guardian: false, allinone: false, crud: false, otel: false, proxy: false };
const check = (choices, extra = {}) =>
  validateChoices(choices, { modules: MODULES, available: ALL, exists: () => true, ...extra });
const withSet = (pairs) =>
  pairs.reduce((c, [k, v]) => setPath(c, k, v), defaultChoices({ modules: MODULES }));

describe('defaults y setPath', () => {
  it('los defaults son válidos', () => {
    const c = defaultChoices({ modules: MODULES });
    expect(check(c).errors).toEqual([]);
    expect(c.bffs).toEqual({ 'admin-bff': { mode: 'db' }, 'crm-bff': { mode: 'db' } });
    expect(c.notifications.channels).toEqual(['inbox', 'email']);
  });
  it('setPath coerciona listas, booleanos y números sin mutar', () => {
    const base = defaultChoices({ modules: MODULES });
    const next = setPath(
      setPath(base, 'identity.providers', 'local,guardian'),
      'identity.local.lockoutMinutes',
      '30',
    );
    expect(next.identity.providers).toEqual(['local', 'guardian']);
    expect(next.identity.local.lockoutMinutes).toBe(30);
    expect(base.identity.providers).toEqual(['local']);
    expect(setPath(base, 'observability.otel', 'on').observability.otel).toBe(true);
  });
  it('pasar un BFF a proxy completa los defaults recomendados', () => {
    const c = setPath(defaultChoices({ modules: MODULES }), 'bffs.crm-bff.mode', 'proxy');
    expect(c.bffs['crm-bff'].m2m).toEqual({
      mode: 'client-credentials',
      actorAssertion: { alg: 'EdDSA' },
    });
    expect(proxyDefaults({}).m2m.mode).toBe('client-credentials');
  });
});

describe('combinaciones inválidas', () => {
  const errors = (pairs, extra) => check(withSet(pairs), extra).errors.join('\n');
  it('permisos por token con solo local', () => {
    expect(errors([['identity.permissionsSource', 'token']])).toMatch(/requiere un proveedor OIDC/);
    expect(errors([['identity.permissionsSource', 'endpoint']])).toMatch(
      /requiere un proveedor OIDC/,
    );
  });
  it('proveedor, fuente y formato desconocidos', () => {
    expect(errors([['identity.providers', 'ldap']])).toMatch(/desconocido 'ldap'/);
    expect(errors([['identity.providers', '']])).toMatch(/al menos un proveedor/);
    expect(
      errors([
        ['identity.providers', 'local,keycloak'],
        ['identity.permissionsSource', 'token'],
        ['identity.permissionsFormat', 'x'],
      ]),
    ).toMatch(/permissionsFormat/);
  });
  it('local: hash y parámetros', () => {
    expect(errors([['identity.local.hash', 'md5']])).toMatch(/argon2id/);
    expect(errors([['identity.local.passwordMinLength', '4']])).toMatch(/>= 8/);
  });
  it('admin-bff no puede ser proxy', () => {
    expect(errors([['bffs.admin-bff.mode', 'proxy']])).toMatch(/necesita su base propia/);
  });
  it('proxy: upstream inválido, m2m inválido, session-token con solo local', () => {
    const proxy = [['bffs.crm-bff.mode', 'proxy']];
    expect(errors([...proxy, ['bffs.crm-bff.upstream', 'ftp://x']])).toMatch(/URL http\(s\)/);
    expect(errors([...proxy, ['bffs.crm-bff.m2m.mode', 'basic']])).toMatch(/m2m.mode inválido/);
    expect(errors([...proxy, ['bffs.crm-bff.m2m.mode', 'session-token']])).toMatch(
      /requiere un proveedor OIDC/,
    );
    expect(errors([...proxy, ['bffs.crm-bff.m2m.actorAssertion.alg', 'RS1']])).toMatch(
      /alg inválido/,
    );
  });
  it('aserción del actor con session-token/token-exchange es redundante', () => {
    const c = withSet([
      ['identity.providers', 'keycloak'],
      ['identity.permissionsSource', 'token'],
      ['bffs.crm-bff.mode', 'proxy'],
      ['bffs.crm-bff.m2m.mode', 'session-token'],
      ['bffs.crm-bff.m2m.actorAssertion.enabled', 'true'],
    ]);
    expect(check(c).errors.join()).toMatch(/no aplica con session-token/);
    expect(check(setPath(c, 'bffs.crm-bff.m2m.actorAssertion.enabled', 'null')).errors).toEqual([]);
  });
  it('módulos, auditoría, notificaciones, despliegue y marca', () => {
    expect(errors([['audit.own', 'false']])).toMatch(/auditoría propia y\/o guardian/);
    expect(errors([['notifications.channels', 'inbox,telegram']])).toMatch(/telegram/);
    expect(errors([['notifications.channels', 'fcm']])).toMatch(/fcm requiere push/);
    expect(errors([['deploy', 'lambda']])).toMatch(/lambda/);
    expect(errors([['brand.tokens', 'x.json']], { exists: () => false })).toMatch(/no existe/);
    expect(errors([['brand.defaultLanguage', 'pt']])).toMatch(/defaultLanguage/);
    expect(errors([['notifications.content', 'false']])).toMatch(/requiere notifications.content/);
    const noContent = validateChoices(defaultChoices({ modules: ['auth-bff'] }), {
      modules: ['auth-bff'],
      available: ALL,
      exists: () => true,
    });
    expect(noContent.errors).toEqual([]);
    expect(noContent.warnings.join()).toMatch(/NOTIFIER=log/);
    expect(
      validateChoices(defaultChoices({ modules: ['shell'] }), {
        modules: ['shell'],
        available: ALL,
        exists: () => true,
      }).errors.join(),
    ).toMatch(/auth-bff/);
  });
});

describe('piezas que todavía no existen', () => {
  const wants = [
    ['identity.providers', 'local,guardian'],
    ['identity.permissionsSource', 'endpoint'],
    ['deploy', 'k8s,allinone'],
    ['observability.otel', 'on'],
    ['bffs.crm-bff.mode', 'proxy'],
    ['bffs.crm-bff.openapi', 'https://core.example.test/openapi.json'],
  ];
  it('fallan sin --allow-pending, con el nombre de la pieza', () => {
    const msg = check(withSet(wants), { available: NONE }).errors.join('\n');
    for (const piece of [
      'preset guardian',
      'allinone',
      'TelemetryModule',
      'ProxyModule',
      'knx:crud',
    ])
      expect(msg).toContain(piece);
  });
  it('con --allow-pending quedan registradas', () => {
    const r = check(withSet(wants), { available: NONE, allowPending: true });
    expect(r.errors).toEqual([]);
    expect(r.pending.sort()).toEqual(['allinone', 'crud', 'guardian', 'otel', 'proxy']);
  });
  it('detectAvailability mira los archivos reales', () => {
    const exists = (p) => p.replaceAll('\\', '/').endsWith('packages/allinone');
    expect(detectAvailability({ platformRoot: '/p', source: undefined, exists })).toEqual({
      guardian: false,
      allinone: true,
      crud: false,
      otel: false,
      proxy: false,
    });
  });
});

describe('artefactos generados', () => {
  const guardian = withSet([
    ['identity.providers', 'local,guardian,keycloak'],
    ['identity.permissionsSource', 'mixed'],
    ['identity.permissionsFormat', 'colon'],
  ]);
  it('authEnv cubre local, guardian y OIDC, y separa los secretos', () => {
    const env = authEnv(guardian);
    const map = Object.fromEntries(env.config);
    expect(map.AUTH_PROVIDERS).toBe('local,guardian,keycloak');
    expect(map.AUTH_LOCAL_PERMISSIONS_SOURCE).toBe('database');
    expect(map.AUTH_GUARDIAN_PRESET).toBe('guardian');
    expect(map.AUTH_GUARDIAN_PERMISSIONS_SOURCE).toBe('claims,database');
    expect(map.AUTH_KEYCLOAK_TYPE).toBe('oidc');
    expect(map.PERMISSIONS_MAP).toBe('{"format":"colon"}');
    expect(env.secrets).toEqual(['AUTH_GUARDIAN_CLIENT_SECRET', 'AUTH_KEYCLOAK_CLIENT_SECRET']);
    const endpoint = authEnv(
      withSet([
        ['identity.providers', 'guardian'],
        ['identity.permissionsSource', 'endpoint'],
      ]),
    );
    expect(endpoint.config.some(([k]) => k === 'AUTH_GUARDIAN_PERMISSIONS_SOURCE')).toBe(false);
  });
  it('renderEnvTemplate es idempotente y conserva lo que está fuera del bloque', () => {
    const env = authEnv(guardian);
    const once = renderEnvTemplate('LOG_LEVEL=info\n', env);
    expect(renderEnvTemplate(once, env)).toBe(once);
    expect(once.startsWith('LOG_LEVEL=info\n')).toBe(true);
    expect(renderEnvTemplate(once, authEnv(defaultChoices({ modules: MODULES })))).toContain(
      'AUTH_PROVIDERS=local',
    );
  });
  it('proxyEnv según el modo M2M', () => {
    const cc = proxyEnv(proxyDefaults({ upstream: 'https://core.example.test' }));
    expect(cc.secrets).toEqual(['M2M_CLIENT_SECRET', 'PROXY_ACTOR_ASSERTION_PRIVATE_KEY']);
    expect(
      proxyEnv(proxyDefaults({ m2m: { mode: 'legacy-basic', actorAssertion: { alg: 'HS256' } } }))
        .secrets,
    ).toEqual(['M2M_BASIC_PASSWORD', 'PROXY_ACTOR_ASSERTION_SECRET']);
    expect(proxyEnv(proxyDefaults({ m2m: { mode: 'session-token' } })).secrets).toEqual([]);
  });
  it('patchConfigMap reemplaza y agrega claves', () => {
    const out = patchConfigMap("data:\n  AUTH_PROVIDERS: local\n  X: '1'\n", [
      ['AUTH_PROVIDERS', 'local,guardian'],
      ['NEW', 'a'],
    ]);
    expect(out).toBe("data:\n  AUTH_PROVIDERS: 'local,guardian'\n  X: '1'\n  NEW: 'a'\n");
  });
  it('renderDecisions resume lo elegido', () => {
    const proxy = withSet([
      ['bffs.crm-bff.mode', 'proxy'],
      ['bffs.crm-bff.upstream', 'https://core.example.test'],
    ]);
    const doc = renderDecisions(proxy, { name: 'acme', mode: 'consume' });
    expect(doc).toContain(
      '| BFF crm-bff | proxy -> https://core.example.test, M2M client-credentials, aserción del actor EdDSA |',
    );
    expect(doc).toContain('pnpm knx:config');
  });
});

describe('flags -> elecciones', () => {
  const choices = (argv) => choicesFromArgs(parseArgs(argv), MODULES);
  it('traduce cada flag', () => {
    const c = choices([
      '--identity',
      'local,guardian',
      '--permissions-source',
      'mixed',
      '--permissions-format',
      'dot',
      '--bff',
      'crm-bff=proxy',
      '--upstream-url',
      'crm-bff=https://core.example.test',
      '--m2m',
      'crm-bff=mtls',
      '--actor-alg',
      'crm-bff=ES256',
      '--audit',
      'own,guardian',
      '--audit-relay',
      'off',
      '--notifications',
      'inbox,push',
      '--deploy',
      'k8s,allinone',
      '--otel',
      'on',
      '--languages',
      'es,pt',
      '--default-language',
      'pt',
      '--set',
      'identity.local.lockoutMinutes=45',
    ]);
    expect(c.identity).toMatchObject({
      providers: ['local', 'guardian'],
      permissionsSource: 'mixed',
      permissionsFormat: 'dot',
    });
    expect(c.identity.local.lockoutMinutes).toBe(45);
    expect(c.bffs['crm-bff']).toMatchObject({
      mode: 'proxy',
      upstream: 'https://core.example.test',
      m2m: { mode: 'mtls', actorAssertion: { alg: 'ES256' } },
    });
    expect(c.audit).toEqual({ own: true, guardian: true, relay: false });
    expect(c.notifications).toEqual({ content: true, channels: ['inbox', 'push'] });
    expect(c.deploy).toEqual(['k8s', 'allinone']);
    expect(c.observability.otel).toBe(true);
    expect(c.brand).toMatchObject({ languages: ['es', 'pt'], defaultLanguage: 'pt' });
  });
  it('--notifications none apaga content; flags de proxy sobre un BFF db fallan', () => {
    expect(choices(['--notifications', 'none']).notifications).toEqual({
      content: false,
      channels: [],
    });
    expect(() => choices(['--m2m', 'crm-bff=mtls'])).toThrow(/no es proxy/);
    expect(() => choices(['--bff', 'crm-bff'])).toThrow(/<modulo>=<valor>/);
  });
  it('resolveOptions rechaza combinaciones inválidas con la lista de errores', () => {
    const args = parseArgs([
      '--name',
      'acme',
      '--owner',
      'acme-org',
      '--dest',
      'out/x',
      '--modules',
      'shell,auth-bff,crm-bff',
      '--identity',
      'local',
      '--permissions-source',
      'token',
      '--yes',
    ]);
    expect(() => resolveOptions({ ...args, available: ALL })).toThrow(
      /elecciones inválidas[\s\S]*requiere un proveedor OIDC/,
    );
    const ok = resolveOptions({ ...args, permissionsSource: 'local', available: ALL });
    expect(ok.choices.identity.permissionsSource).toBe('local');
  });
});

describe('wizard (respuestas fijas)', () => {
  const scripted = (answers) => {
    const asked = [];
    return {
      asked,
      ask: async (question, def) => {
        asked.push(question);
        const hit = Object.entries(answers).find(([key]) => question.includes(key));
        return hit ? hit[1] : (def ?? '');
      },
    };
  };
  it('completa lo que falta con defaults recomendados y respeta los flags ya dados', async () => {
    const { ask, asked } = scripted({
      'Nombre del sistema': 'acme',
      Owner: 'acme-org',
      Identidad: 'local,keycloak',
      'crm-bff: db': 'proxy',
      'crm-bff: URL del upstream': 'https://core.example.test',
      'modo M2M': 'client-credentials',
    });
    const out = await runWizard({ modules: 'shell,auth-bff,crm-bff,content', deploy: 'k8s' }, ask);
    expect(out).toMatchObject({
      name: 'acme',
      owner: 'acme-org',
      scope: '@acme',
      identity: 'local,keycloak',
      permissionsSource: 'token',
      permissionsFormat: 'native',
      audit: 'own',
      otel: 'off',
      languages: 'es,en',
      defaultLanguage: 'es',
    });
    expect(out.bff).toEqual(['crm-bff=proxy']);
    expect(out.upstreamUrl).toEqual(['crm-bff=https://core.example.test']);
    expect(out.actorAlg).toEqual(['crm-bff=EdDSA']);
    expect(asked.some((q) => q.includes('Despliegue'))).toBe(false);
    const c = choicesFromArgs(out, ['shell', 'auth-bff', 'crm-bff', 'content']);
    expect(
      validateChoices(c, {
        modules: ['shell', 'auth-bff', 'crm-bff', 'content'],
        available: ALL,
        exists: () => true,
      }).errors,
    ).toEqual([]);
  });
});
