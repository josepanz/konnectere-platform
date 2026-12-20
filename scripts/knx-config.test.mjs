import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultChoices } from './lib/choices.mjs';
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
