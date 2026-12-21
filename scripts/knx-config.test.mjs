import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultChoices, setPath } from './lib/choices.mjs';
import { applyConfigChange } from './knx-config.mjs';

const ALL = { guardian: true, allinone: true, crud: true, otel: true, proxy: true };
let dir;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function repo(module = 'auth-bff') {
  dir = mkdtempSync(join(tmpdir(), 'knx-cfg-cmd-'));
  const modules = ['shell', 'auth-bff', 'crm-bff', 'content'];
  writeFileSync(
    join(dir, 'platform.config.json'),
    JSON.stringify({
      name: 'acme',
      module,
      mode: 'consume',
      modules,
      choices: defaultChoices({ modules }),
    }),
  );
  mkdirSync(join(dir, 'k8s/base'), { recursive: true });
  writeFileSync(join(dir, 'k8s/base/configmap.yaml'), 'data:\n  AUTH_PROVIDERS: local\n');
  return dir;
}
const text = (files, rel) => files.find((f) => f.rel === rel)?.content;

describe('applyConfigChange', () => {
  it('cambia una elección y regenera config, env, configmap y documento (idempotente)', () => {
    repo();
    const first = applyConfigChange(dir, 'identity.providers', 'local,keycloak', {
      available: ALL,
    });
    expect(text(first.files, '.env.template')).toContain('AUTH_PROVIDERS=local,keycloak');
    expect(text(first.files, 'k8s/base/configmap.yaml')).toContain(
      "AUTH_PROVIDERS: 'local,keycloak'",
    );
    expect(text(first.files, 'docs/decisiones-instalacion.md')).toContain('local, keycloak');
    for (const f of first.files) {
      mkdirSync(join(dir, f.rel, '..'), { recursive: true });
      writeFileSync(join(dir, f.rel), f.content);
    }
    const second = applyConfigChange(dir, 'identity.providers', 'local,keycloak', {
      available: ALL,
    });
    expect(second.files).toEqual(first.files);
  });
  it('cookie.prefix reescribe COOKIE_PREFIX en un BFF db y en la config runtime del shell', () => {
    repo('crm-bff');
    writeFileSync(join(dir, '.env.template'), 'DATABASE_URL=x\n');
    const bff = applyConfigChange(dir, 'cookie.prefix', 'acme', { available: ALL });
    expect(text(bff.files, '.env.template')).toMatch(
      /^DATABASE_URL=x\n[\s\S]*^COOKIE_PREFIX=acme$/m,
    );
    expect(text(bff.files, 'k8s/base/configmap.yaml')).toContain("COOKIE_PREFIX: 'acme'");
    expect(bff.config.choices.cookie).toEqual({ prefix: 'acme' });
    rmSync(dir, { recursive: true, force: true });
    repo('shell');
    mkdirSync(join(dir, 'public/config'), { recursive: true });
    mkdirSync(join(dir, 'docker'), { recursive: true });
    writeFileSync(
      join(dir, 'public/config/env.js'),
      "window.__KNX_ENV__ = {\n  COOKIE_PREFIX: 'knx',\n};\n",
    );
    writeFileSync(join(dir, 'docker/18-knx-config.envsh'), 'for knx_name in APP_NAME; do\n');
    const shell = applyConfigChange(dir, 'cookie.prefix', 'tkb', { available: ALL });
    expect(text(shell.files, 'public/config/env.js')).toContain("COOKIE_PREFIX: 'tkb',");
    expect(text(shell.files, 'public/config/env.js')).not.toContain("'knx'");
    expect(text(shell.files, 'docker/18-knx-config.envsh')).toContain('APP_NAME COOKIE_PREFIX;');
    expect(text(shell.files, 'k8s/base/configmap.yaml')).toContain("COOKIE_PREFIX: 'tkb'");
    expect(() => applyConfigChange(dir, 'cookie.prefix', 'on', { available: ALL })).toThrow(
      /cookie\.prefix/,
    );
  });
  it('un cambio inválido lanza y no devuelve archivos', () => {
    repo();
    expect(() =>
      applyConfigChange(dir, 'identity.permissionsSource', 'token', { available: ALL }),
    ).toThrow(/cambio inválido[\s\S]*OIDC/);
    expect(() =>
      applyConfigChange(dir, 'deploy', 'k8s,allinone', { available: { ...ALL, allinone: false } }),
    ).toThrow(/allinone/);
  });
  it('en un repo proxy regenera las variables del proxy', () => {
    repo('crm-bff');
    const out = applyConfigChange(dir, 'bffs.crm-bff.mode', 'proxy', { available: ALL });
    expect(text(out.files, '.env.template')).toContain('PROXY_AUTH_MODE=client-credentials');
    const next = JSON.parse(text(out.files, 'platform.config.json'));
    expect(next.choices.bffs['crm-bff'].mode).toBe('proxy');
    expect(readFileSync(join(dir, 'platform.config.json'), 'utf8')).not.toContain('"proxy"');
  });
  it('observability.otel on agrega las variables de OpenTelemetry (auth-bff y proxy)', () => {
    repo();
    const auth = applyConfigChange(dir, 'observability.otel', 'true', { available: ALL });
    expect(text(auth.files, '.env.template')).toContain('OTEL_ENABLED=true');
    expect(text(auth.files, '.env.template')).toContain('OTEL_SERVICE_NAME=auth-bff');
    expect(text(auth.files, 'k8s/base/configmap.yaml')).toContain(
      "OTEL_EXPORTER_OTLP_ENDPOINT: 'http://otel-collector:4318'",
    );
    expect(text(auth.files, 'docs/decisiones-instalacion.md')).toContain(
      '| OpenTelemetry | activo |',
    );
    rmSync(dir, { recursive: true, force: true });
    repo('crm-bff');
    writeFileSync(
      join(dir, 'platform.config.json'),
      text(
        applyConfigChange(dir, 'observability.otel', 'true', { available: ALL }).files,
        'platform.config.json',
      ),
    );
    const proxy = applyConfigChange(dir, 'bffs.crm-bff.mode', 'proxy', { available: ALL });
    expect(text(proxy.files, '.env.template')).toContain('OTEL_SERVICE_NAME=crm-bff');
    expect(() =>
      applyConfigChange(dir, 'observability.otel', 'true', { available: { ...ALL, otel: false } }),
    ).toThrow(/TelemetryModule/);
  });
  it('sin choices o sin config falla con un mensaje claro', () => {
    dir = mkdtempSync(join(tmpdir(), 'knx-cfg-cmd-'));
    expect(() => applyConfigChange(dir, 'deploy', 'k8s')).toThrow(/no hay platform.config.json/);
  });
});

describe('instancia ya creada', () => {
  /** Instancia en disco: <root>/acme-<module> con su config, y el auth-bff hermano con el preset guardian. */
  function instance(module, choices, extra = {}) {
    const root = mkdtempSync(join(tmpdir(), 'knx-cfg-inst-'));
    dir = root;
    const modules = ['shell', 'auth-bff', 'orders-bff'];
    const repoDir = join(root, `acme-${module}`);
    mkdirSync(join(root, 'acme-auth-bff', 'src', 'config'), { recursive: true });
    writeFileSync(
      join(root, 'acme-auth-bff', 'src', 'config', 'provider-presets.ts'),
      'export const PROVIDER_PRESETS = { guardian: GUARDIAN };\n',
    );
    mkdirSync(repoDir, { recursive: true });
    writeFileSync(
      join(repoDir, 'platform.config.json'),
      JSON.stringify({ name: 'acme', module, mode: 'consume', modules, choices, ...extra }),
    );
    return { root, repoDir, platformRoot: join(root, 'platform') };
  }
  const guardian = () =>
    setPath(
      setPath(
        defaultChoices({ modules: ['shell', 'auth-bff'] }),
        'identity.providers',
        'local,guardian',
      ),
      'identity.permissionsSource',
      'endpoint',
    );

  it('con guardian ya instalado no exige --allow-pending (preset del auth-bff hermano)', () => {
    // Registrado como pendiente al instanciar, pero el auth-bff de la instancia ya trae el preset.
    const { repoDir, platformRoot } = instance('shell', guardian(), { pending: ['guardian'] });
    const out = applyConfigChange(repoDir, 'deploy', 'k8s', { platformRoot });
    expect(out.warnings.join()).not.toMatch(/guardian/);
    expect(JSON.parse(text(out.files, 'platform.config.json')).pending).toBeUndefined();
  });

  it('lo elegido y no pendiente cuenta como instalado; lo pendiente sigue pidiendo --allow-pending', () => {
    const choices = setPath(
      defaultChoices({ modules: ['shell', 'auth-bff'] }),
      'deploy',
      'k8s,allinone',
    );
    const installed = instance('shell', choices);
    expect(() =>
      applyConfigChange(installed.repoDir, 'brand.languages', 'es,en,pt', installed),
    ).not.toThrow();
    rmSync(dir, { recursive: true, force: true });
    const pending = instance('shell', choices, { pending: ['allinone'] });
    expect(() =>
      applyConfigChange(pending.repoDir, 'brand.languages', 'es,en,pt', pending),
    ).toThrow(/allinone/);
  });

  it('no revalida rutas de insumos que no cambian; las nuevas se guardan relativas al repo', () => {
    const choices = setPath(guardian(), 'brand.tokens', '../../otra-maquina/tokens.json');
    const { root, repoDir, platformRoot } = instance('shell', choices);
    const out = applyConfigChange(repoDir, 'deploy', 'k8s', { platformRoot });
    expect(JSON.parse(text(out.files, 'platform.config.json')).choices.brand.tokens).toBe(
      '../../otra-maquina/tokens.json',
    );
    writeFileSync(join(root, 'tokens.json'), '{}');
    const moved = applyConfigChange(repoDir, 'brand.tokens', 'tokens.json', {
      platformRoot,
      cwd: root,
    });
    expect(JSON.parse(text(moved.files, 'platform.config.json')).choices.brand.tokens).toBe(
      '../tokens.json',
    );
    expect(() =>
      applyConfigChange(repoDir, 'brand.tokens', 'no-existe.json', { platformRoot, cwd: root }),
    ).toThrow(/brand.tokens/);
  });

  it('cambiar a un formato no nativo completa el módulo de PERMISSIONS_MAP', () => {
    const { repoDir, platformRoot } = instance('auth-bff', guardian());
    const out = applyConfigChange(repoDir, 'identity.permissionsFormat', 'colon', { platformRoot });
    expect(text(out.files, '.env.template')).toContain(
      'PERMISSIONS_MAP={"format":"colon","module":"acme"}',
    );
  });
});
