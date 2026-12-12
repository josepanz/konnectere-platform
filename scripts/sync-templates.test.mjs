import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyConditionals, detectMigrate, parseArgs, planFor, sync } from './sync-templates.mjs';

const dests = (kind, flags) => planFor(kind, flags).map(([, to]) => to);

describe('planFor', () => {
  it('todos los tipos reciben dependabot y su auto-merge', () => {
    for (const kind of ['lib', 'web', 'bff']) {
      expect(dests(kind)).toContain('.github/dependabot.yml');
      expect(dests(kind)).toContain('.github/workflows/dependabot-auto-merge.yml');
    }
  });

  it('lib usa la variante de dependabot sin docker', () => {
    const lib = planFor('lib').find(([, to]) => to === '.github/dependabot.yml');
    const web = planFor('web').find(([, to]) => to === '.github/dependabot.yml');
    expect(lib?.[0]).toBe('github/dependabot.lib.yml');
    expect(web?.[0]).toBe('github/dependabot.yml');
  });

  it('mfe-notify sólo con --mfe (lib/web)', () => {
    expect(dests('web')).not.toContain('.github/workflows/mfe-notify.yml');
    expect(dests('web', { mfe: true })).toContain('.github/workflows/mfe-notify.yml');
    expect(dests('lib', { mfe: true })).toContain('scripts/mfe/notify.mjs');
    expect(() => planFor('bff', { mfe: true })).toThrow(/--mfe/);
  });

  it('mfe-bump y drift sólo con --shell (web)', () => {
    expect(dests('web')).not.toContain('.github/workflows/mfe-bump.yml');
    const shell = dests('web', { shell: true });
    expect(shell).toContain('.github/workflows/mfe-bump.yml');
    expect(shell).toContain('.github/workflows/mfe-drift-report.yml');
    expect(shell).toContain('scripts/mfe/bump.mjs');
    expect(() => planFor('lib', { shell: true })).toThrow(/--shell/);
    expect(() => planFor('web', { shell: true, mfe: true })).toThrow(/excluyentes/);
  });

  it('bundle sólo en lib y web', () => {
    expect(dests('web')).toContain('scripts/check-bundle-size.mjs');
    expect(dests('lib')).toContain('bundle-budget.json');
    expect(dests('bff')).not.toContain('scripts/check-bundle-size.mjs');
  });

  it('rechaza un kind inválido', () => {
    expect(() => planFor('x')).toThrow(/kind/);
  });
});

describe('parseArgs', () => {
  it('lee flags y destino', () => {
    expect(parseArgs(['repo', '--kind', 'web', '--shell', '--dry-run'])).toMatchObject({
      target: 'repo',
      kind: 'web',
      shell: true,
      mfe: false,
      dryRun: true,
    });
  });
});

describe('sync', () => {
  it('copia las plantillas y respeta konnectere:keep y create-only', () => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    mkdirSync(join(target, '.github', 'workflows'), { recursive: true });
    writeFileSync(
      join(target, '.github', 'workflows', 'ci.yml'),
      '# konnectere:keep\nname: propio\n',
    );
    writeFileSync(join(target, 'bundle-budget.json'), '{"entries":[]}\n');

    const result = sync({ target, kind: 'web', name: 'konnectere-crm-web', mfe: true });

    expect(result.kept).toContain('.github/workflows/ci.yml');
    expect(result.kept).toContain('bundle-budget.json');
    expect(readFileSync(join(target, '.github', 'workflows', 'ci.yml'), 'utf8')).toContain(
      'propio',
    );
    expect(readFileSync(join(target, 'bundle-budget.json'), 'utf8')).toBe('{"entries":[]}\n');
    expect(existsSync(join(target, '.github', 'workflows', 'mfe-notify.yml'))).toBe(true);
    expect(existsSync(join(target, '.github', 'dependabot.yml'))).toBe(true);
    expect(existsSync(join(target, 'scripts', 'mfe', 'bump.mjs'))).toBe(false);
  });

  it('no pisa .agents/rules/architecture.md existente y lo crea si falta', () => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    const file = join(target, '.agents', 'rules', 'architecture.md');
    mkdirSync(join(target, '.agents', 'rules'), { recursive: true });
    writeFileSync(file, '# reglas de dominio propias\n');
    const result = sync({ target, kind: 'bff', name: 'konnectere-crm-bff' });
    expect(result.kept).toContain('.agents/rules/architecture.md');
    expect(readFileSync(file, 'utf8')).toBe('# reglas de dominio propias\n');
    expect(existsSync(join(target, '.agents', 'rules', 'security.md'))).toBe(true);

    const fresh = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    sync({ target: fresh, kind: 'bff', name: 'konnectere-crm-bff' });
    expect(existsSync(join(fresh, '.agents', 'rules', 'architecture.md'))).toBe(true);
  });

  it('con --shell no pisa los k8s existentes', () => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    mkdirSync(join(target, 'k8s', 'base'), { recursive: true });
    writeFileSync(join(target, 'k8s', 'base', 'configmap.yaml'), 'propio: true\n');
    const result = sync({ target, kind: 'web', name: 'konnectere-shell', shell: true });
    expect(result.kept).toContain('k8s/base/configmap.yaml');
    expect(readFileSync(join(target, 'k8s', 'base', 'configmap.yaml'), 'utf8')).toBe(
      'propio: true\n',
    );
    expect(existsSync(join(target, 'k8s', 'base', 'deployment.yaml'))).toBe(true);
  });

  it('--dry-run no escribe nada', () => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    const result = sync({ target, kind: 'lib', dryRun: true });
    expect(result.written.length).toBeGreaterThan(0);
    expect(existsSync(join(target, '.github'))).toBe(false);
  });
});

describe('CONTRIBUTING condicional', () => {
  const contributing = (opts) => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    sync({ target, name: 'konnectere-x', ...opts });
    return readFileSync(join(target, 'CONTRIBUTING.md'), 'utf8');
  };

  it('--mfe incluye la sección de propagación de un MFE', () => {
    const text = contributing({ kind: 'lib', mfe: true });
    expect(text).toContain('## Propagación de un MFE al shell');
    expect(text).not.toContain('## Propagación de MFEs al shell');
    expect(text).not.toContain('konnectere:');
  });

  it('el shell recibe una sección corta propia', () => {
    const text = contributing({ kind: 'web', shell: true });
    expect(text).toContain('## Propagación de MFEs al shell');
    expect(text).toContain('pnpm mfe:add');
    expect(text).not.toContain('## Propagación de un MFE al shell');
    expect(text).not.toContain('konnectere:');
  });

  it('sin --mfe ni --shell no hay sección de propagación', () => {
    const text = contributing({ kind: 'bff' });
    expect(text).not.toContain('Propagación');
    expect(text).not.toContain('konnectere:');
    expect(text.endsWith('plantilla).\n')).toBe(true);
  });
});

describe('migrate (opt-in, ADR 0013)', () => {
  const bff = (setup) => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    setup?.(target);
    return target;
  };
  const read = (target, rel) => readFileSync(join(target, rel), 'utf8');

  it('sin el target ni job-migrate.yaml no cambia nada', () => {
    const target = bff();
    expect(detectMigrate(target)).toBe(false);
    const result = sync({ target, kind: 'bff', name: 'konnectere-crm-bff' });
    expect(result.written).not.toContain('k8s/components/migrate/job-migrate.yaml');
    expect(read(target, '.github/workflows/ci.yml')).not.toContain('image-smoke');
    expect(read(target, '.github/workflows/docker.yml')).not.toContain('-migrate');
    expect(read(target, '.github/workflows/deploy.yml')).not.toContain('job/$job');
    expect(read(target, 'k8s/overlays/qa/kustomization.yaml')).not.toContain('components/migrate');
    expect(read(target, '.github/workflows/ci.yml')).not.toContain('konnectere:');
  });

  it('se detecta por el target migrate del Dockerfile', () => {
    const target = bff((t) =>
      writeFileSync(join(t, 'Dockerfile'), 'FROM runtime-base AS migrate\nCMD []\n'),
    );
    expect(detectMigrate(target)).toBe(true);
  });

  it('se detecta por un job-migrate.yaml en k8s/', () => {
    const target = bff((t) => {
      mkdirSync(join(t, 'k8s', 'components', 'migrate'), { recursive: true });
      writeFileSync(join(t, 'k8s', 'components', 'migrate', 'job-migrate.yaml'), 'kind: Job\n');
    });
    expect(detectMigrate(target)).toBe(true);
  });

  it('con migrate activa imagen -migrate, Job, espera en deploy e image-smoke, personalizados', () => {
    const target = bff();
    const result = sync({ target, kind: 'bff', name: 'konnectere-crm-bff', migrate: true });
    expect(result.written).toContain('k8s/components/migrate/job-migrate.yaml');
    expect(read(target, '.github/workflows/docker.yml')).toContain('-migrate');
    expect(read(target, '.github/workflows/docker.yml')).toContain('target: migrate');
    expect(read(target, '.github/workflows/deploy.yml')).toContain('job/$job');
    const ci = read(target, '.github/workflows/ci.yml');
    expect(ci).toContain('image-smoke');
    expect(ci).toContain('/api/crm/v1/health');
    expect(ci).not.toContain('/api/mod/');
    expect(read(target, 'k8s/overlays/qa/kustomization.yaml')).toContain(
      '../../components/migrate',
    );
    const job = read(target, 'k8s/components/migrate/job-migrate.yaml');
    expect(job).toContain('name: konnectere-crm-bff-migrate');
    expect(job).toContain('image: konnectere-crm-bff-migrate');
    expect(job).toContain('name: konnectere-crm-bff-secrets');
    expect(read(target, 'k8s/components/migrate/kustomization.yaml')).toContain(
      'newName: ghcr.io/josepanz/konnectere-crm-bff-migrate',
    );
    for (const file of ['ci', 'docker', 'deploy'])
      expect(read(target, `.github/workflows/${file}.yml`)).not.toContain('konnectere:');
  });

  it('migrate no aplica a web', () => {
    const target = bff();
    const result = sync({ target, kind: 'web', name: 'konnectere-x-web', migrate: true });
    expect(result.written).not.toContain('k8s/components/migrate/job-migrate.yaml');
  });

  it('applyConditionals resuelve bloques YAML', () => {
    const input = 'a\n  # konnectere:if migrate\n  b\n  # konnectere:end\nc\n';
    expect(applyConditionals(input, { migrate: true })).toBe('a\n  b\nc\n');
    expect(applyConditionals(input, { migrate: false })).toBe('a\nc\n');
  });
});
