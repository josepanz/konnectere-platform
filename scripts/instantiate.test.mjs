import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findLeftovers, instantiate, parseArgs, readTree, resolveOptions } from './instantiate.mjs';

const B = ['konne', 'ctere'].join('');
const O = ['jose', 'panz'].join('');

function put(root, rel, content) {
  const file = join(root, ...rel.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** Repos origen mínimos pero representativos (shell, bff, MFEs y librerías). */
function makeSources(src) {
  const pkg = (name, extra = {}) => JSON.stringify({ name, version: '1.2.3', ...extra }, null, 2);
  const common = (repo) => {
    put(src, `${B}-${repo}/.npmrc`, `@${O}:registry=https://npm.pkg.github.com\n`);
    put(src, `${B}-${repo}/CHANGELOG.md`, `# ${B} changelog\n`);
    put(src, `${B}-${repo}/pnpm-lock.yaml`, `lock ${B}\n`);
    put(src, `${B}-${repo}/.env`, 'SECRET=1\n');
    put(src, `${B}-${repo}/.env.example`, `ISSUER=http://${B}.example.com\n`);
    put(src, `${B}-${repo}/node_modules/x/index.js`, B);
    put(src, `${B}-${repo}/dist/out.js`, B);
    put(src, `${B}-${repo}/logo.png`, Buffer.from([0x89, 0x50, 0x00, 0x47]));
    put(src, `${B}-${repo}/docs/${B}-notes.md`, `Notas de ${B}\n`);
  };
  for (const repo of ['shell', 'auth-bff', 'admin-web', 'crm-web', 'ui', 'auth-web', 'platform']) {
    common(repo);
  }
  put(
    src,
    `${B}-shell/package.json`,
    pkg(`${B}-shell`, {
      dependencies: {
        [`@${B}/ui`]: `npm:@${O}/${B}-ui@1.4.0`,
        [`@${B}/auth-web`]: `npm:@${O}/${B}-auth-web@1.1.0`,
        [`@${B}/admin-web`]: `npm:@${O}/${B}-admin-web@1.2.0`,
        [`@${B}/crm-web`]: `npm:@${O}/${B}-crm-web@1.0.0`,
      },
    }),
  );
  put(
    src,
    `${B}-shell/src/modules/registry.ts`,
    `import type { ${B[0].toUpperCase()}${B.slice(1)}Module } from '@${B}/contracts';
// mfe:imports:start
import { authModule } from '@${B}/auth-web';
import { adminModule } from '@${B}/admin-web';
import { crmModule } from '@${B}/crm-web';
// mfe:imports:end
export const modules = [
  // mfe:modules:start
  authModule,
  adminModule,
  crmModule,
  // mfe:modules:end
];
`,
  );
  put(
    src,
    `${B}-shell/src/app.css`,
    `/* mfe:sources:start */
@source '../node_modules/@${B}/auth-web/dist';
@source '../node_modules/@${B}/admin-web/dist';
@source '../node_modules/@${B}/crm-web/dist';
/* mfe:sources:end */
`,
  );
  put(
    src,
    `${B}-shell/k8s/base/kustomization.yaml`,
    `newName: ghcr.io/${O}/${B}-shell\nnamespace: ${B}-develop\n`,
  );
  put(src, `${B}-shell/README.md`, `# ${B}-shell\nVer ../${B}-platform/compose y @${O}/${B}-ui.\n`);
  put(
    src,
    `${B}-auth-bff/package.json`,
    pkg(`${B}-auth-bff`, { dependencies: { [`@${B}/bff-kit`]: `npm:@${O}/${B}-bff-kit@1.13.0` } }),
  );
  put(
    src,
    `${B}-auth-bff/src/main.ts`,
    `import { SessionModule } from '@${B}/bff-kit'; // DB ${B}_auth\n`,
  );
  put(
    src,
    `${B}-admin-web/package.json`,
    pkg(`@${O}/${B}-admin-web`, { dependencies: { [`@${B}/ui`]: `npm:@${O}/${B}-ui@1.4.0` } }),
  );
  put(src, `${B}-crm-web/package.json`, pkg(`@${O}/${B}-crm-web`));
  put(src, `${B}-ui/package.json`, pkg(`@${O}/${B}-ui`));
  put(
    src,
    `${B}-auth-web/package.json`,
    pkg(`@${O}/${B}-auth-web`, { dependencies: { [`@${B}/ui`]: `npm:@${O}/${B}-ui@1.4.0` } }),
  );
  put(src, `${B}-platform/package.json`, pkg(`${B}-platform`));
  put(
    src,
    `${B}-platform/packages/bff-kit/package.json`,
    pkg(`@${O}/${B}-bff-kit`, { version: '1.13.0' }),
  );
  put(src, `${B}-platform/scripts/instantiate.mjs`, `// ${B}`);
  put(
    src,
    `${B}-ui/src/runtime.ts`,
    "export const COOKIE = 'knx_sid'; const env = '__KNX_ENV__';\n",
  );
}

let root;
let src;
let dest;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'knx-inst-'));
  src = join(root, 'src');
  dest = join(root, 'out', 'acme');
  makeSources(src);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const base = (extra = {}) => ({
  name: 'acme',
  display: 'Acme Backoffice',
  owner: 'acme-org',
  scope: '@acme',
  dest,
  source: src,
  modules: 'shell,auth-bff,admin-web',
  noGit: true,
  ...extra,
});
// platformRoot apunta al origen de pruebas (versión del upstream = bff-kit del fixture).
const options = (extra) =>
  resolveOptions(base(extra), { platformRoot: join(src, `${B}-platform`) });
const read = (repo, rel) => readFileSync(join(dest, `acme-${repo}`, rel), 'utf8');

describe('parseArgs / resolveOptions', () => {
  it('parsea flags y rechaza desconocidos o sin valor', () => {
    expect(parseArgs(['--name', 'acme', '--dry-run'])).toEqual({ name: 'acme', dryRun: true });
    expect(() => parseArgs(['--nope'])).toThrow(/desconocido/);
    expect(() => parseArgs(['--name'])).toThrow(/requiere un valor/);
  });
  it('valida nombre, modo, módulos y tech-prefix', () => {
    expect(() => options({ name: 'Bad Name' })).toThrow(/--name/);
    expect(() => options({ name: `${B}x` })).toThrow(/original/);
    expect(() => options({ mode: 'x' })).toThrow(/--mode/);
    expect(() => options({ modules: 'shell,zzz' })).toThrow(/zzz/);
    expect(() => options({ modules: 'shell,ui' })).toThrow(/--mode fork/);
    expect(() => options({ techPrefix: 'acx' })).toThrow(/fork/);
    expect(options({ mode: 'fork', techPrefix: 'acx' }).modules).toContain('platform');
  });
  it('completa defaults', () => {
    const o = options();
    expect(o.config.imageRegistry).toBe('ghcr.io/acme-org');
    expect(o.config.registry).toBe('npm.pkg.github.com');
    expect(o.config.upstream.version).toBe('1.13.0');
  });
});

describe('modo consume', () => {
  it('copia, renombra, conserva las librerías del upstream y pasa la verificación', () => {
    const { repos } = instantiate(options());
    expect(repos.map((r) => r.name)).toEqual(['acme-shell', 'acme-auth-bff', 'acme-admin-web']);

    const shell = JSON.parse(read('shell', 'package.json'));
    expect(shell.name).toBe('acme-shell');
    expect(shell.version).toBe('0.1.0');
    expect(shell.dependencies[`@${B}/ui`]).toBe(`npm:@${O}/${B}-ui@1.4.0`);
    expect(shell.dependencies[`@${B}/auth-web`]).toBe(`npm:@${O}/${B}-auth-web@1.1.0`);
    expect(shell.dependencies['@acme/admin-web']).toBe('npm:@acme/acme-admin-web@0.1.0');
    expect(shell.dependencies['@acme/crm-web']).toBeUndefined();

    const registry = read('shell', 'src/modules/registry.ts');
    expect(registry).toContain("'@acme/admin-web'");
    expect(registry).not.toContain('crm');
    expect(registry).toContain(`'@${B}/auth-web'`);
    expect(registry).toContain(`${B[0].toUpperCase()}${B.slice(1)}Module`);
    expect(read('shell', 'src/app.css')).not.toContain('crm-web');

    expect(read('shell', 'k8s/base/kustomization.yaml')).toBe(
      'newName: ghcr.io/acme-org/acme-shell\nnamespace: acme-develop\n',
    );
    expect(read('shell', 'README.md')).toContain('../upstream-platform/compose');
    const npmrc = read('shell', '.npmrc');
    expect(npmrc).toContain('@acme:registry=https://npm.pkg.github.com');
    expect(npmrc).toContain(`@${O}:registry=https://npm.pkg.github.com`);
    expect(read('auth-bff', 'src/main.ts')).toContain('acme_auth');
    expect(read('auth-bff', 'src/main.ts')).toContain(`@${B}/bff-kit`);
    expect(read('admin-web', 'docs/acme-notes.md')).toBe('Notas de acme\n');
    expect(read('shell', 'CHANGELOG.md')).toMatch(/^# Changelog/);
    const cfg = JSON.parse(read('shell', 'platform.config.json'));
    expect(cfg).toMatchObject({
      name: 'acme',
      scope: '@acme',
      owner: 'acme-org',
      upstream: { version: '1.13.0' },
    });
  });

  it('no copia secretos, artefactos, lockfiles ni historia; conserva los .env.example', () => {
    instantiate(options());
    const repo = join(dest, 'acme-shell');
    for (const rel of ['.env', 'pnpm-lock.yaml', 'node_modules', 'dist', '.git']) {
      expect(existsSync(join(repo, rel))).toBe(false);
    }
    expect(readFileSync(join(repo, '.env.example'), 'utf8')).toContain('acme.example.com');
    expect(readFileSync(join(repo, 'logo.png')).length).toBe(4);
  });

  it('--strict falla porque las dependencias del upstream cuentan como restos', () => {
    expect(() => instantiate(options({ strict: true }))).toThrow(/restos/);
    expect(existsSync(dest)).toBe(false);
  });

  it('--dry-run no escribe nada', () => {
    const { repos } = instantiate(options({ dryRun: true }));
    expect(repos).toHaveLength(3);
    expect(existsSync(dest)).toBe(false);
  });

  it('el destino existente exige --force y es idempotente', () => {
    instantiate(options());
    expect(() => instantiate(options())).toThrow(/--force/);
    const first = read('shell', 'package.json');
    instantiate(options({ force: true }));
    expect(read('shell', 'package.json')).toBe(first);
  });

  it('un nombre de archivo con el nombre original en un binario se renombra (y se verifica por nombre)', () => {
    put(src, `${B}-shell/assets/${B}-logo.png`, Buffer.from([0, 1, 2]));
    instantiate(options());
    expect(existsSync(join(dest, 'acme-shell', 'assets', 'acme-logo.png'))).toBe(true);
  });

  it('crea el repo git nuevo con el primer commit y las ramas largas', () => {
    instantiate(options({ noGit: false, modules: 'admin-web' }));
    const repo = join(dest, 'acme-admin-web');
    const log = spawnSync('git', ['log', '--format=%s'], { cwd: repo, encoding: 'utf8' });
    expect(log.stdout.trim().split('\n')).toEqual([`chore: instancia desde ${B} 1.13.0`]);
    const branches = spawnSync('git', ['branch', '--format=%(refname:short)'], {
      cwd: repo,
      encoding: 'utf8',
    });
    expect(branches.stdout.split('\n').filter(Boolean).sort()).toEqual(['develop', 'master', 'qa']);
  });
});

describe('modo fork', () => {
  it('copia las librerías, las renombra bajo el scope nuevo y no deja restos (estricto)', () => {
    const { repos } = instantiate(
      options({ mode: 'fork', modules: 'shell,admin-web', strict: true }),
    );
    expect(repos.map((r) => r.name).sort()).toEqual(
      ['acme-admin-web', 'acme-auth-web', 'acme-platform', 'acme-shell', 'acme-ui'].sort(),
    );
    const shell = JSON.parse(read('shell', 'package.json'));
    expect(shell.dependencies['@acme/ui']).toBe('npm:@acme/acme-ui@0.1.0');
    expect(shell.dependencies['@acme/crm-web']).toBeUndefined();
    expect(read('shell', 'src/modules/registry.ts')).toContain('AcmeModule');
    expect(existsSync(join(dest, 'acme-platform', 'scripts', 'instantiate.mjs'))).toBe(false);
    const cfg = JSON.parse(read('shell', 'platform.config.json'));
    expect(cfg.upstream).toBeUndefined();
  });

  it('--tech-prefix cambia los prefijos técnicos de forma consistente', () => {
    instantiate(options({ mode: 'fork', modules: 'admin-web', techPrefix: 'acx' }));
    expect(read('ui', 'src/runtime.ts')).toBe(
      "export const COOKIE = 'acx_sid'; const env = '__ACX_ENV__';\n",
    );
  });
});

describe('findLeftovers', () => {
  const file = (rel, text, binary = false) => ({ rel, data: Buffer.from(text), binary });
  it('reporta archivo:línea y nombres de archivo; ignora el contenido de binarios', () => {
    const out = findLeftovers([
      file('a/b.md', `ok\nvía ${B.toUpperCase()}\n`),
      file(`img/${B}.png`, B, true),
      file('c.txt', `${O}`),
    ]);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatch(/^a\/b\.md:2: /);
    expect(out[1]).toContain('nombre de archivo');
  });
  it('consume permite solo las dependencias declaradas del upstream', () => {
    const dep = `"@${B}/ui": "npm:@${O}/${B}-ui@1"`;
    expect(findLeftovers([file('package.json', dep)], { consume: true })).toEqual([]);
    expect(
      findLeftovers([file('package.json', dep)], { consume: true, strict: true }),
    ).toHaveLength(1);
    expect(
      findLeftovers([file('package.json', `@${B}/admin-web`)], { consume: true }),
    ).toHaveLength(1);
    expect(findLeftovers([file('x.md', `@${B}/ui`)], { consume: true })).toEqual([]);
  });
  it('readTree lee un árbol escrito (rutas con / en Windows)', () => {
    put(root, 'tree/a/b.txt', 'x');
    expect(readTree(join(root, 'tree')).map((f) => f.rel)).toEqual(['a/b.txt']);
  });
});
