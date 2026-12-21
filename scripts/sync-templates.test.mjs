import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyConditionals,
  detectMigrate,
  inferRepoName,
  parseArgs,
  planFor,
  planSync,
  resolveModule,
  sync,
} from './sync-templates.mjs';

const dests = (kind, flags) => planFor(kind, flags).map(([, to]) => to);

describe('planFor', () => {
  it('todos los tipos reciben .gitlab/ci/extensions.yml (el glob del include no puede quedar vacío)', () => {
    for (const kind of ['lib', 'web', 'bff'])
      expect(dests(kind)).toContain('.gitlab/ci/extensions.yml');
  });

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
    expect(shell).toContain('.github/workflows/mfe-refresh.yml');
    expect(shell).toContain('.github/workflows/mfe-drift-report.yml');
    expect(shell).toContain('scripts/mfe/bump.mjs');
    expect(shell).toContain('.github/workflows/mfe-promote.yml');
    expect(shell).not.toContain('.github/workflows/mfe-channel-guard.yml');
    expect(shell).toContain('.gitlab/ci/mfe-promote.yml');
    expect(shell).toContain('scripts/mfe/promote.mjs');
    expect(shell).toContain('scripts/mfe/channel-guard.mjs');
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

describe('plantillas de CI', () => {
  const tpl = (p) =>
    readFileSync(join(fileURLToPath(new URL('../templates', import.meta.url)), p), 'utf8');

  it.each(['ci-lib', 'ci-web', 'ci-bff'])(
    '%s: verify corre format:check y no ignora rutas (check requerido)',
    (name) => {
      const text = tpl(`github/workflows/${name}.yml`);
      expect(text).toContain('run: pnpm format:check');
      expect(tpl('gitlab/.gitlab-ci.yml')).toContain('script: [pnpm format:check, pnpm lint');
    },
  );

  it('GitLab: el job lint corre format:check', () => {
    expect(tpl('gitlab/.gitlab-ci.yml')).toMatch(/script: \[pnpm format:check, pnpm lint/);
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

describe('inferRepoName', () => {
  it('usa el remote origin antes que el nombre del directorio', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'knx-name-')), 'crm-bff');
    mkdirSync(dir);
    spawnSync('git', ['init', '-q', dir]);
    spawnSync('git', [
      '-C',
      dir,
      'remote',
      'add',
      'origin',
      'https://github.com/josepanz/konnectere-crm-bff.git',
    ]);
    expect(inferRepoName(dir)).toBe('konnectere-crm-bff');
  });
  it('sin origin cae al nombre del directorio', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'knx-name-')), 'konnectere-x-web');
    mkdirSync(dir);
    expect(inferRepoName(dir)).toBe('konnectere-x-web');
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

  it('k8s: el Deployment y el Job de migración usan el ServiceAccount del repo (no `app`)', () => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    sync({ target, kind: 'bff', name: 'konnectere-crm-bff', migrate: true });
    for (const f of ['k8s/base/deployment.yaml', 'k8s/components/migrate/job-migrate.yaml']) {
      const text = readFileSync(join(target, f), 'utf8');
      expect(text).toContain('serviceAccountName: konnectere-crm-bff');
      expect(text).not.toMatch(/serviceAccountName: app\b/);
    }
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

describe('integration.yml (solo bff)', () => {
  const read = (target, rel) => readFileSync(join(target, rel), 'utf8');

  const withScript = () => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    writeFileSync(
      join(target, 'package.json'),
      JSON.stringify({ scripts: { 'test:integration': 'vitest run' } }),
    );
    return target;
  };

  it('sin el script test:integration lo omite con aviso (no es un error)', () => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    writeFileSync(join(target, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
    const result = sync({ target, kind: 'bff', name: 'konnectere-crm-bff' });
    expect(result.written).not.toContain('.github/workflows/integration.yml');
    expect(result.skipped).toEqual([
      expect.objectContaining({
        file: '.github/workflows/integration.yml',
        reason: 'integration.yml omitido: falta el script test:integration',
      }),
    ]);
    expect(existsSync(join(target, '.github', 'workflows', 'integration.yml'))).toBe(false);
    // Sin package.json tampoco se agrega.
    const bare = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    expect(sync({ target: bare, kind: 'bff', name: 'konnectere-crm-bff' }).skipped).toHaveLength(1);
  });

  it('con el script lo agrega y no avisa', () => {
    const target = withScript();
    const result = sync({ target, kind: 'bff', name: 'konnectere-crm-bff' });
    expect(result.written).toContain('.github/workflows/integration.yml');
    expect(result.skipped).toEqual([]);
  });

  it('bff lo recibe en el plan; lib y web no', () => {
    expect(dests('bff')).toContain('.github/workflows/integration.yml');
    expect(dests('lib')).not.toContain('.github/workflows/integration.yml');
    expect(dests('web')).not.toContain('.github/workflows/integration.yml');
  });

  it('Postgres 18, prisma generate, migraciones, tests sin skips y KNX_AUDIT_REQUIRE_PG', () => {
    const target = withScript();
    sync({ target, kind: 'bff', name: 'konnectere-crm-bff' });
    const text = read(target, '.github/workflows/integration.yml');
    expect(text).toContain('postgres:18');
    expect(text).toContain('pnpm prisma:generate');
    expect(text).toContain('pnpm db:migrate');
    expect(text).toContain('pnpm test:integration');
    expect(text).toContain("KNX_AUDIT_REQUIRE_PG: 'true'");
  });

  it('no pisa uno existente marcado konnectere:keep, y sí uno sin marcar', () => {
    const target = withScript();
    const file = join(target, '.github', 'workflows', 'integration.yml');
    mkdirSync(join(target, '.github', 'workflows'), { recursive: true });
    writeFileSync(file, '# konnectere:keep\nname: propio\n');
    const result = sync({ target, kind: 'bff', name: 'konnectere-crm-bff' });
    expect(result.kept).toContain('.github/workflows/integration.yml');
    expect(readFileSync(file, 'utf8')).toContain('name: propio');

    writeFileSync(file, 'name: viejo\n');
    sync({ target, kind: 'bff', name: 'konnectere-crm-bff' });
    expect(readFileSync(file, 'utf8')).toContain('postgres:18');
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

  it('applyConditionals resuelve bloques Markdown (con la línea en blanco previa)', () => {
    const input = 'a\n\n<!-- konnectere:if mfe -->\nb\n\n<!-- konnectere:end -->\nc\n';
    expect(applyConditionals(input, { mfe: true })).toBe('a\nb\nc\n');
    expect(applyConditionals(input, { mfe: false })).toBe('a\nc\n');
  });

  it('applyConditionals deja intactos los bloques sin cerrar o con condición desconocida', () => {
    const open = 'a\n<!-- konnectere:if mfe -->\nb\n';
    const unknown = 'a\n<!-- konnectere:if otra -->\nb\n<!-- konnectere:end -->\n';
    expect(applyConditionals(open, { mfe: false })).toBe(open);
    expect(applyConditionals(unknown, {})).toBe(unknown);
  });

  it('applyConditionals resuelve varios bloques YAML con condiciones distintas', () => {
    const input =
      '# konnectere:if mfe\nx\n# konnectere:end\n# konnectere:if migrate\ny\n# konnectere:end\nz\n';
    expect(applyConditionals(input, { mfe: true, migrate: false })).toBe('x\nz\n');
    expect(applyConditionals(input, { mfe: false, migrate: true })).toBe('y\nz\n');
  });
});

describe('módulo del BFF (health /api/<modulo>/v1)', () => {
  const mk = (setup) => {
    const target = mkdtempSync(join(tmpdir(), 'knx-mod-'));
    setup?.(target);
    return target;
  };
  const read = (target, rel) => readFileSync(join(target, rel), 'utf8');

  it('resolveModule: --module gana, luego el Dockerfile existente, luego el nombre del repo', () => {
    const withDockerfile = mk((t) =>
      writeFileSync(join(t, 'Dockerfile'), 'ARG MODULE_ID=billing\n'),
    );
    expect(resolveModule(withDockerfile, 'konnectere-content', 'forzado')).toBe('forzado');
    expect(resolveModule(withDockerfile, 'konnectere-content')).toBe('billing');
    expect(resolveModule(mk(), 'konnectere-content')).toBe('content');
    expect(resolveModule(mk(), 'konnectere-crm-bff')).toBe('crm');
    expect(resolveModule(mk(), 'otro-nombre')).toBeUndefined();
    const plantilla = mk((t) => writeFileSync(join(t, 'Dockerfile'), 'ARG MODULE_ID=mod\n'));
    expect(resolveModule(plantilla, 'konnectere-content')).toBe('content');
  });

  it('un repo sin sufijo (konnectere-content) conserva su health real en CI y k8s', () => {
    const target = mk();
    sync({ target, kind: 'bff', name: 'konnectere-content', migrate: true });
    for (const rel of ['.github/workflows/ci.yml', 'k8s/base/deployment.yaml']) {
      expect(read(target, rel)).toContain('/api/content/v1/health');
      expect(read(target, rel)).not.toContain('/api/mod/');
    }
    expect(read(target, 'Dockerfile')).toContain('ARG MODULE_ID=content');
  });

  it('--module explícito se respeta aunque el nombre no encaje', () => {
    const target = mk();
    sync({ target, kind: 'bff', name: 'servicio-x', module: 'comms' });
    expect(read(target, 'k8s/base/deployment.yaml')).toContain('/api/comms/v1/health');
  });

  it('un segundo sync no vuelve a /api/mod/ aunque el nombre no sirva para inferir', () => {
    const target = mk();
    sync({ target, kind: 'bff', name: 'servicio-x', module: 'comms' });
    sync({ target, kind: 'bff', name: 'servicio-x' });
    expect(read(target, 'Dockerfile')).toContain('ARG MODULE_ID=comms');
    expect(read(target, 'k8s/base/deployment.yaml')).toContain('/api/comms/v1/health');
  });

  it('falla en vez de dejar el marcador /api/mod/ si no se puede inferir', () => {
    expect(() => sync({ target: mk(), kind: 'bff', name: 'servicio-x' })).toThrow(/--module/);
  });
});

describe('seguridad en CI (ADR 0014)', () => {
  it('todos los tipos reciben security.yml y la configuración se crea sólo si falta', () => {
    for (const kind of ['lib', 'web', 'bff']) {
      const plan = planFor(kind);
      expect(plan).toContainEqual([
        'github/workflows/security.yml',
        '.github/workflows/security.yml',
      ]);
      for (const file of [
        '.gitleaks.toml',
        '.trivyignore',
        '.jscpd.json',
        'sonar-project.properties',
      ])
        expect(plan).toContainEqual([`repo/${file}`, file, 'create-only']);
    }
  });

  it('cada plantilla de CI invoca el job security reutilizable', () => {
    for (const kind of ['lib', 'web', 'bff']) {
      const ci = readFileSync(
        join(import.meta.dirname, '..', 'templates', 'github', 'workflows', `ci-${kind}.yml`),
        'utf8',
      );
      expect(ci).toMatch(/\n {2}security:\n {4}uses: \.\/\.github\/workflows\/security\.yml/);
    }
  });

  it('el workflow propio de platform es idéntico a la plantilla', () => {
    const root = join(import.meta.dirname, '..');
    expect(readFileSync(join(root, '.github/workflows/security.yml'), 'utf8')).toBe(
      readFileSync(join(root, 'templates/github/workflows/security.yml'), 'utf8'),
    );
  });

  it('los toggles usan la visibilidad del repo o la variable, y SonarCloud exige su variable', () => {
    const wf = readFileSync(
      join(import.meta.dirname, '..', 'templates', 'github', 'workflows', 'security.yml'),
      'utf8',
    );
    for (const v of ['SECURITY_CODEQL', 'SECURITY_DEPENDENCY_REVIEW', 'SECURITY_SARIF_UPLOAD'])
      expect(wf).toContain(`vars.${v} == 'true'`);
    expect(wf).toContain("vars.SECURITY_SONAR == 'true'");
    expect(wf.match(/github\.event\.repository\.private == false/g)?.length).toBeGreaterThanOrEqual(
      3,
    );
  });
});

describe('endurecimiento de plantillas', () => {
  const synced = (opts) => {
    const target = mkdtempSync(join(tmpdir(), 'knx-sync-'));
    sync({ target, name: 'konnectere-x', module: 'x', ...opts });
    return (file) => readFileSync(join(target, file), 'utf8');
  };

  it('el Dockerfile del BFF aplana un rootfs sin npm, corepack ni yarn y aplica apk upgrade', () => {
    const dockerfile = synced({ kind: 'bff' })('Dockerfile');
    const rootfs = dockerfile.split('AS rootfs')[1].split('FROM scratch')[0];
    expect(rootfs).toContain('apk upgrade --no-cache');
    expect(rootfs).toMatch(/rm -rf \/usr\/local\/lib\/node_modules .*\/usr\/local\/bin\/npm/);
    expect(rootfs).toContain('/usr/local/bin/corepack');
    expect(rootfs).toContain('/usr/local/bin/yarn');
    expect(dockerfile).toContain('FROM scratch AS runtime-base');
    expect(dockerfile.slice(dockerfile.lastIndexOf('AS runtime'))).not.toContain('apk ');
  });

  it('el Dockerfile del BFF sólo trae el target migrate con --migrate', () => {
    const plain = synced({ kind: 'bff', migrate: false })('Dockerfile');
    const withMigrate = synced({ kind: 'bff', migrate: true })('Dockerfile');
    expect(plain).not.toMatch(/AS migrate/);
    expect(plain).not.toContain('migrate-deps');
    expect(withMigrate).toContain('FROM runtime-base AS migrate');
    expect(withMigrate).toContain('FROM runtime-base AS runtime');
    expect(withMigrate).not.toContain('konnectere:');
    expect(plain).not.toContain('konnectere:');
  });

  it('el Dockerfile web aplica apk upgrade como root y vuelve a USER 101', () => {
    const runtime = synced({ kind: 'web' })('Dockerfile').split('AS runtime')[1];
    expect(runtime.indexOf('USER root')).toBeLessThan(runtime.indexOf('apk upgrade --no-cache'));
    expect(runtime.trimEnd().split('\n').includes('USER 101')).toBe(true);
    expect(runtime.lastIndexOf('USER 101')).toBeGreaterThan(runtime.indexOf('apk upgrade'));
  });

  it('GitLab: build:remote y dist-remote sólo con --mfe; check de tamaño siempre', () => {
    const mfe = synced({ kind: 'lib', mfe: true })('.gitlab-ci.yml');
    const plain = synced({ kind: 'lib' })('.gitlab-ci.yml');
    expect(mfe).toContain('- pnpm build:remote');
    expect(mfe).toContain('- dist-remote/');
    expect(plain).not.toContain('build:remote');
    expect(plain).not.toContain('dist-remote');
    for (const text of [mfe, plain]) {
      expect(text).toContain('node scripts/check-bundle-size.mjs');
      expect(text).not.toContain('konnectere:');
    }
  });

  it('GitHub: build remoto en el CI sólo con --mfe (lib y web)', () => {
    for (const kind of ['lib', 'web']) {
      expect(synced({ kind, mfe: true })('.github/workflows/ci.yml')).toContain(
        'pnpm build:remote',
      );
      expect(synced({ kind })('.github/workflows/ci.yml')).not.toContain('build:remote');
    }
  });

  it('GitLab sin migrate: TARGET_ARGS queda vacío y el build no recibe --target', () => {
    const text = synced({ kind: 'bff', migrate: false })('.gitlab-ci.yml');
    expect(text).toContain('TARGET_ARGS=""');
    expect(text).not.toContain('--target');
  });
});

describe('sync-templates CLI', () => {
  it('un destino inexistente termina con mensaje y código 1, sin stack trace', () => {
    const res = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL('./sync-templates.mjs', import.meta.url)),
        'no-existe-xyz',
        '--kind',
        'lib',
      ],
      { encoding: 'utf8' },
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('ERROR: No existe el destino');
    expect(res.stderr).not.toContain('at ');
  });
});

describe('MFE vacío (--scaffold, plantilla mfe-web)', () => {
  it('solo con --kind web --mfe; el esqueleto es create-only', () => {
    expect(() => planFor('web', { scaffold: true })).toThrow(/--scaffold/);
    expect(() => planFor('bff', { scaffold: true })).toThrow(/--scaffold/);
    expect(planFor('web', { mfe: true, scaffold: true })[0]).toEqual([
      'mfe-web',
      '.',
      'create-only',
    ]);
    expect(parseArgs(['x', '--kind', 'web', '--mfe', '--scaffold']).scaffold).toBe(true);
  });

  it('personaliza manifest, paquete y marcador de src/generated para el módulo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knx-scaffold-'));
    const { files } = planSync({
      target: dir,
      kind: 'web',
      mfe: true,
      scaffold: true,
      name: 'konnectere-sales-orders-web',
      module: 'sales-orders',
    });
    const file = (rel) => files.find((f) => f.rel === rel)?.content ?? '';
    expect(file('src/module.tsx')).toContain('export const salesOrdersModule: KonnectereModule');
    expect(file('src/module.tsx')).toContain("displayName: 'Sales Orders'");
    expect(file('src/module.tsx')).toContain("export const BASE_PATH = '/sales-orders';");
    expect(file('vite.remote.config.ts')).toContain("name: 'konnectere_sales_orders'");
    expect(file('src/generated/index.ts').startsWith('// knx:generated')).toBe(true);
    const pkg = JSON.parse(file('package.json'));
    expect(pkg.name).toMatch(/-sales-orders-web$/);
    expect(pkg.devDependencies['@konnectere/contracts']).toMatch(/^npm:.+@\^\d/);
    expect(pkg.devDependencies['@konnectere/ui']).toMatch(/@\^\d/);
    expect(files.map((f) => f.rel)).toContain('.github/workflows/ci.yml');
    expect(files.filter((f) => /\{\{[A-Z_]+\}\}/.test(f.content)).map((f) => f.rel)).toEqual([]);
    // Lo existente en el repo no se pisa (create-only).
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/module.tsx'), '// propio');
    const again = planSync({
      target: dir,
      kind: 'web',
      mfe: true,
      scaffold: true,
      name: 'konnectere-sales-orders-web',
      module: 'sales-orders',
    });
    expect(again.kept).toContain('src/module.tsx');
  });
});
