import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveConfig } from '../mfe/config.mjs';
import { sync } from '../sync-templates.mjs';
import { isOriginalIdentity, renamePath, renameText } from './identity.mjs';

const CONSUME = resolveConfig({
  name: 'acme',
  displayName: 'Acme Backoffice',
  scope: '@acme',
  owner: 'acme-org',
  packagePrefix: 'acme-',
  aliasScope: '@acme',
  registry: 'registry.acme.example',
  imageRegistry: 'ghcr.io/acme-org',
});
const FORK = resolveConfig({ ...CONSUME, upstream: null });

describe('renameText', () => {
  it('no cambia nada con la identidad original', () => {
    const text = '@josepanz/konnectere-ui ghcr.io/josepanz/konnectere-shell Konnectere';
    expect(isOriginalIdentity(resolveConfig())).toBe(true);
    expect(renameText(text, resolveConfig())).toBe(text);
  });
  it('consume: renombra lo propio y conserva las librerías del upstream', () => {
    const text = [
      '"@konnectere/ui": "npm:@josepanz/konnectere-ui@1.4.0"',
      '"@konnectere/admin-web": "npm:@josepanz/konnectere-admin-web@1.2.0"',
      'image: ghcr.io/josepanz/konnectere-shell',
      'import type { KonnectereModule } from "@konnectere/contracts";',
      'ecosistema Konnectere en konnectere.example.com por josepanz',
      '../konnectere-platform/compose',
      'KONNECTERE_X, konnectere_auth, konnectere-bot',
    ].join('\n');
    const out = renameText(text, CONSUME, { relPath: 'src/x.ts' });
    expect(out).toContain('"@konnectere/ui": "npm:@josepanz/konnectere-ui@1.4.0"');
    expect(out).toContain('"@acme/admin-web": "npm:@acme/acme-admin-web@1.2.0"');
    expect(out).toContain('image: ghcr.io/acme-org/acme-shell');
    expect(out).toContain('KonnectereModule');
    expect(out).toContain('@konnectere/contracts');
    expect(out).toContain('Acme Backoffice en acme.example.com por acme-org');
    expect(out).toContain('../upstream-platform/compose');
    expect(out).toContain('ACME_X, acme_auth, acme-bot');
  });
  it('consume: KonnectereModule en prosa (no código) se renombra', () => {
    expect(renameText('un KonnectereModule', CONSUME, { relPath: 'README.md' })).toBe(
      'un AcmeModule',
    );
  });
  it('fork: renombra también las librerías y los identificadores', () => {
    const out = renameText(
      '"@konnectere/ui": "npm:@josepanz/konnectere-ui@1.4.0" KonnectereModule',
      FORK,
      { relPath: 'a.ts' },
    );
    expect(out).toBe('"@acme/ui": "npm:@acme/acme-ui@1.4.0" AcmeModule');
  });
  it('renamePath renombra segmentos', () => {
    expect(renamePath('compose/keycloak/konnectere-realm.json', FORK)).toBe(
      'compose/keycloak/acme-realm.json',
    );
  });
});

describe('sync-templates con identidad propia', () => {
  const dirs = [];
  afterEach(() => {
    while (dirs.length > 0) rmSync(dirs.pop(), { recursive: true, force: true });
  });

  it('escribe las plantillas con scope, owner, registry e imagen del repo destino', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knx-sync-id-'));
    dirs.push(dir);
    mkdirSync(join(dir, 'acme-crm-bff'));
    const target = join(dir, 'acme-crm-bff');
    writeFileSync(join(target, 'platform.config.json'), JSON.stringify(CONSUME));
    const result = sync({ target, kind: 'bff', name: 'acme-crm-bff', module: 'crm' });
    expect(result.skipped.map((s) => s.file)).toEqual(['.github/workflows/integration.yml']);
    const npmrc = readFileSync(join(target, '.npmrc'), 'utf8');
    expect(npmrc).toContain('@acme:registry=https://registry.acme.example');
    expect(npmrc).toContain('@josepanz:registry=https://registry.acme.example');
    const kustom = readFileSync(join(target, 'k8s/base/kustomization.yaml'), 'utf8');
    expect(kustom).toContain('newName: ghcr.io/acme-org/acme-crm-bff');
    expect(readFileSync(join(target, '.github/CODEOWNERS'), 'utf8')).toContain('@acme-org');
    const ws = readFileSync(join(target, 'pnpm-workspace.yaml'), 'utf8');
    expect(ws).toContain("'@acme/*'");
    expect(ws).toContain("'@josepanz/*'");
    const dependabot = readFileSync(join(target, '.github/dependabot.yml'), 'utf8');
    expect(dependabot).not.toMatch(/josepanz/);
  });
});
