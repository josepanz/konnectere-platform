import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addProxyBff,
  addWeb,
  findLeftovers,
  instantiate,
  parseArgs,
  readTree,
  resolveOptions,
} from './instantiate.mjs';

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
  put(
    src,
    `${B}-shell/vite.config.ts`,
    `  const proxy = {
    '/api/auth': target('DEV_PROXY_AUTH', 3001),
    '/api/crm': target('DEV_PROXY_CRM', 3003),
  };
`,
  );
  put(
    src,
    `${B}-shell/k8s/ingress/ingress.yaml`,
    `      paths:
          - path: /api/auth
            pathType: Prefix
            backend: { service: { name: ${B}-auth-bff, port: { number: 80 } } }
          - path: /
            pathType: Prefix
            backend: { service: { name: ${B}-shell, port: { number: 80 } } }
`,
  );
  put(
    src,
    `${B}-auth-bff/.env.template`,
    `DATABASE_URL=postgresql://${B}:pw@localhost:5432/${B}_auth\nREDIS_URL=redis://localhost:6379\nSESSION_STRATEGY=redis\nAUTH_PROVIDERS=keycloak,local\n`,
  );
  put(src, `${B}-shell/public/config/env.js`, "window.__KNX_ENV__ = {\n  APP_NAME: 'X',\n};\n");
  put(
    src,
    `${B}-shell/docker/18-knx-config.envsh`,
    '  for knx_name in APP_NAME ENVIRONMENT; do\n    echo "$knx_name"\n  done\n',
  );
  put(src, `${B}-shell/README.md`, `# ${B}-shell\nVer ../${B}-platform/compose y @${O}/${B}-ui.\n`);
  put(
    src,
    `${B}-auth-bff/package.json`,
    pkg(`${B}-auth-bff`, { dependencies: { [`@${B}/bff-kit`]: `npm:@${O}/${B}-bff-kit@1.13.0` } }),
  );
  put(
    src,
    `${B}-auth-bff/k8s/base/configmap.yaml`,
    `# ${B}:keep\ndata:\n  LOG_LEVEL: info\n  AUTH_PROVIDERS: local\n  AUTH_LOCAL_PERMISSIONS_SOURCE: database\n`,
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
    expect(readFileSync(join(repo, 'logo.png'))).toHaveLength(4);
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
    instantiate(options({ noGit: false, modules: 'admin-web,auth-bff' }));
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
      options({ mode: 'fork', modules: 'shell,admin-web,auth-bff', strict: true }),
    );
    expect(repos.map((r) => r.name).sort()).toEqual(
      [
        'acme-admin-web',
        'acme-auth-bff',
        'acme-auth-web',
        'acme-platform',
        'acme-shell',
        'acme-ui',
      ].sort(),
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
    instantiate(options({ mode: 'fork', modules: 'admin-web,auth-bff', techPrefix: 'acx' }));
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

const ALL = { guardian: true, allinone: true, crud: true, otel: true, proxy: true };
const run = (extra) =>
  instantiate(
    resolveOptions(
      { ...base(extra), available: ALL },
      { platformRoot: join(src, `${B}-platform`) },
    ),
  );

describe('elecciones del wizard (no interactivo)', () => {
  it('deja auth-bff configurado con guardian + local y documenta las decisiones', () => {
    run({
      modules: 'shell,auth-bff,admin-web',
      identity: 'local,guardian',
      permissionsSource: 'endpoint',
      audit: 'own,guardian',
      deploy: 'k8s',
    });
    const env = read('auth-bff', '.env.template');
    expect(env).toContain('AUTH_PROVIDERS=local,guardian');
    expect(env).toContain('AUTH_GUARDIAN_PRESET=guardian');
    expect(env).toContain('AUTH_GUARDIAN_CLIENT_SECRET=');
    const map = read('auth-bff', 'k8s/base/configmap.yaml');
    expect(map).toContain("AUTH_PROVIDERS: 'local,guardian'");
    expect(map).toContain("AUTH_GUARDIAN_ISSUER: 'https://guardian.example.test'");
    expect(map).not.toContain('AUTH_GUARDIAN_CLIENT_SECRET');
    const cfg = JSON.parse(read('shell', 'platform.config.json'));
    expect(cfg.module).toBe('shell');
    expect(cfg.modules).toEqual(['shell', 'auth-bff', 'admin-web']);
    expect(cfg.choices.identity).toMatchObject({
      providers: ['local', 'guardian'],
      permissionsSource: 'endpoint',
    });
    expect(read('shell', 'docs/decisiones-instalacion.md')).toContain(
      '| Proveedores de identidad | local, guardian |',
    );
  });

  it('las piezas pendientes quedan registradas en la config con --allow-pending', () => {
    instantiate(
      resolveOptions(
        {
          ...base({
            modules: 'shell,auth-bff',
            deploy: 'k8s,allinone',
            otel: 'on',
            allowPending: true,
          }),
          available: {},
        },
        { platformRoot: join(src, `${B}-platform`) },
      ),
    );
    expect(JSON.parse(read('shell', 'platform.config.json')).pending.sort()).toEqual([
      'allinone',
      'otel',
    ]);
  });

  it('combinación inválida: no escribe nada', () => {
    expect(() => run({ modules: 'shell,auth-bff', permissionsSource: 'token' })).toThrow(
      /requiere un proveedor OIDC/,
    );
    expect(existsSync(dest)).toBe(false);
  });
});

describe('BFF proxy (sin Prisma)', () => {
  it('un <id>-bff nuevo se genera desde la plantilla, ya configurado, sin Prisma ni migraciones', () => {
    const { repos } = run({
      modules: 'shell,auth-bff,orders-bff',
      identity: 'local,keycloak',
      permissionsSource: 'token',
      upstreamUrl: ['orders-bff=https://core.example.test'],
      m2m: ['orders-bff=client-credentials'],
      actorAlg: ['orders-bff=ES256'],
    });
    expect(repos.map((r) => r.name)).toEqual(['acme-shell', 'acme-auth-bff', 'acme-orders-bff']);
    const pkg = JSON.parse(read('orders-bff', 'package.json'));
    expect(pkg.name).toBe('acme-orders-bff');
    expect(pkg.version).toBe('0.1.0');
    expect(pkg.dependencies[`@${B}/bff-kit`]).toMatch(new RegExp(`^npm:@${O}/${B}-bff-kit@`));
    expect(JSON.stringify(pkg)).not.toMatch(/prisma/i);
    const routes = read('orders-bff', 'proxy-routes.yaml');
    expect(routes).toContain("permission: 'orders:orders.read'");
    const env = read('orders-bff', '.env.template');
    expect(env).toContain('PROXY_UPSTREAM_URL=https://core.example.test');
    expect(env).toContain('PROXY_AUTH_MODE=client-credentials');
    expect(env).toContain('PROXY_ACTOR_ASSERTION_ALG=ES256');
    expect(env).toContain('M2M_CLIENT_SECRET=');
    expect(read('orders-bff', 'src/app.ts')).toContain('export async function createApp');
    expect(read('orders-bff', 'src/app.module.ts')).toContain("module: 'orders'");
    expect(read('orders-bff', 'src/constants.ts')).toContain('api/orders/v1');
    expect(existsSync(join(dest, 'acme-orders-bff', 'prisma'))).toBe(false);
    expect(existsSync(join(dest, 'acme-orders-bff', '.github/workflows/integration.yml'))).toBe(
      false,
    );
    expect(existsSync(join(dest, 'acme-orders-bff', '.github/workflows/ci.yml'))).toBe(true);
    expect(read('orders-bff', 'k8s/base/kustomization.yaml')).toContain(
      'ghcr.io/acme-org/acme-orders-bff',
    );
    const cfg = JSON.parse(read('orders-bff', 'platform.config.json'));
    expect(cfg).toMatchObject({
      module: 'orders-bff',
      modules: ['shell', 'auth-bff', 'orders-bff'],
    });
    expect(cfg.choices.bffs['orders-bff']).toMatchObject({
      mode: 'proxy',
      upstream: 'https://core.example.test',
      m2m: { mode: 'client-credentials', actorAssertion: { alg: 'ES256' } },
    });
    expect(read('orders-bff', 'docs/decisiones-instalacion.md')).toContain(
      'BFF orders-bff | proxy -> https://core.example.test',
    );
  });

  it('un BFF existente elegido como proxy usa la plantilla en vez de copiar el repo original', () => {
    run({
      modules: 'auth-bff,crm-bff',
      bff: ['crm-bff=proxy'],
      upstreamUrl: ['crm-bff=https://core.example.test'],
    });
    expect(read('crm-bff', 'proxy-routes.yaml')).toContain("permission: 'crm:orders.read'");
    expect(existsSync(join(dest, 'acme-crm-bff', 'src', 'main.ts'))).toBe(true);
  });

  it('combinaciones inválidas del proxy fallan sin escribir', () => {
    expect(() =>
      run({ modules: 'auth-bff,orders-bff', m2m: ['orders-bff=session-token'] }),
    ).toThrow(/requiere un proveedor OIDC/);
    expect(() => run({ modules: 'auth-bff,admin-bff', bff: ['admin-bff=proxy'] })).toThrow(
      /base propia/,
    );
    expect(existsSync(dest)).toBe(false);
  });

  it('--add-proxy-bff agrega un BFF a una instancia existente con su identidad y elecciones', () => {
    run({ modules: 'shell,auth-bff' });
    const { repo } = addProxyBff(
      {
        addProxyBff: 'billing',
        upstream: 'https://billing.example.test',
        dest,
        noGit: true,
        available: ALL,
      },
      { platformRoot: join(src, `${B}-platform`) },
    );
    expect(repo.name).toBe('acme-billing-bff');
    expect(read('billing-bff', '.env.template')).toContain(
      'PROXY_UPSTREAM_URL=https://billing.example.test',
    );
    expect(JSON.parse(read('billing-bff', 'package.json')).name).toBe('acme-billing-bff');
    expect(JSON.parse(read('billing-bff', 'platform.config.json')).modules).toEqual([
      'shell',
      'auth-bff',
      'billing-bff',
    ]);
    expect(() =>
      addProxyBff({
        addProxyBff: 'billing',
        upstream: 'https://x.example.test',
        dest,
        noGit: true,
        available: ALL,
      }),
    ).toThrow(/ya existe/);
    expect(() => addProxyBff({ addProxyBff: 'x', dest, noGit: true })).toThrow(/--upstream/);
    expect(() =>
      addProxyBff({
        addProxyBff: 'x',
        upstream: 'https://x.example.test',
        dest: join(root, 'vacio'),
        noGit: true,
      }),
    ).toThrow(/ninguna instancia/);
  });
});

describe('marca (tokens.json)', () => {
  it('importa los tokens de marca al shell como brand/brand.json', () => {
    const tokens = join(root, 'tokens.json');
    writeFileSync(
      tokens,
      JSON.stringify({
        color: {
          primary: { $value: '#1d4ed8', $type: 'color' },
          'on-primary': { $value: '#ffffff', $type: 'color' },
        },
      }),
    );
    instantiate(options({ modules: 'shell,auth-bff', brandTokens: tokens }));
    expect(JSON.parse(read('shell', 'brand/brand.json'))).toEqual({
      id: 'acme',
      name: 'Acme Backoffice',
      light: { primary: '#1d4ed8', 'primary-foreground': '#ffffff' },
    });
  });
  it('un tokens.json inexistente es una elección inválida', () => {
    expect(() =>
      options({ modules: 'shell,auth-bff', brandTokens: join(root, 'nope.json') }),
    ).toThrow(/brand.tokens/);
  });
});

describe('instancia real de punta a punta (fallas corregidas)', () => {
  const acme = (extra = {}) =>
    run({
      modules: 'shell,auth-bff,admin-web,orders-bff,orders-web',
      identity: 'local,guardian',
      permissionsSource: 'endpoint',
      permissionsFormat: 'colon',
      upstreamUrl: ['orders-bff=https://core.example.test'],
      ...extra,
    });

  it('COOKIE_PREFIX (default: el nombre) en auth-bff, BFF proxy y la config runtime del shell', () => {
    acme();
    expect(read('auth-bff', '.env.template')).toMatch(/^COOKIE_PREFIX=acme$/m);
    expect(read('orders-bff', '.env.template')).toMatch(/^COOKIE_PREFIX=acme$/m);
    expect(read('orders-bff', 'k8s/base/configmap.yaml')).toContain("COOKIE_PREFIX: 'acme'");
    expect(read('shell', 'public/config/env.js')).toContain("COOKIE_PREFIX: 'acme',");
    expect(read('shell', 'docker/18-knx-config.envsh')).toContain(
      'for knx_name in APP_NAME ENVIRONMENT COOKIE_PREFIX; do',
    );
    expect(read('shell', 'docs/decisiones-instalacion.md')).toContain(
      '| Prefijo de cookies | acme (acme_sid, acme_csrf) |',
    );
    rmSync(dest, { recursive: true, force: true });
    acme({ cookiePrefix: 'tkb' });
    expect(read('auth-bff', '.env.template')).toMatch(/^COOKIE_PREFIX=tkb$/m);
    expect(() => options({ modules: 'shell,auth-bff', cookiePrefix: 'Mal-Prefijo' })).toThrow(
      /cookie\.prefix/,
    );
  });

  it('auth-bff conserva su .env.template base y solo agrega el bloque administrado', () => {
    acme();
    const env = read('auth-bff', '.env.template');
    expect(env).toContain('DATABASE_URL=postgresql://acme:pw@localhost:5432/acme_auth');
    expect(env).toContain('REDIS_URL=redis://localhost:6379');
    expect(env).toContain('SESSION_STRATEGY=redis');
    expect(env).toContain('# (definida en el bloque knx:config) AUTH_PROVIDERS=keycloak,local');
    expect(env.match(/^AUTH_PROVIDERS=/gm)).toEqual(['AUTH_PROVIDERS=']);
    expect(env).toContain('AUTH_PROVIDERS=local,guardian');
  });

  it('PERMISSIONS_MAP con fuente endpoint y formato colon lleva module (default: el único BFF proxy)', () => {
    acme();
    expect(read('auth-bff', '.env.template')).toContain(
      'PERMISSIONS_MAP={"format":"colon","module":"orders"}',
    );
    expect(
      JSON.parse(read('shell', 'platform.config.json')).choices.identity.permissionsModule,
    ).toBe('orders');
    rmSync(dest, { recursive: true, force: true });
    acme({ permissionsModule: 'acme' });
    expect(read('auth-bff', '.env.template')).toContain('"module":"acme"');
    expect(() =>
      options({
        modules: 'shell,auth-bff',
        identity: 'local,keycloak',
        permissionsSource: 'token',
        permissionsFormat: 'dot',
        permissionsModule: 'Mal',
      }),
    ).toThrow(/permissionsModule/);
  });

  it('BFF proxy: .env.template con servidor, sesión y puerto libre; rutas de ejemplo marcadas', () => {
    acme();
    const env = read('orders-bff', '.env.template');
    expect(env).toMatch(/^PORT=3005$/m);
    expect(env).toContain('REDIS_URL=redis://localhost:6379');
    expect(env).toContain('SESSION_STRATEGY=redis');
    expect(env).toContain('PROXY_ROUTES_FILE=proxy-routes.yaml');
    expect(env).toContain('PROXY_UPSTREAM_URL=https://core.example.test');
    expect(read('orders-bff', 'proxy-routes.yaml')).toContain('# knx:example:begin');
  });

  it('el shell conoce los módulos nuevos: proxy de Vite, Ingress y registro del MFE', () => {
    acme();
    expect(read('shell', 'vite.config.ts')).toContain(
      "'/api/orders': target('DEV_PROXY_ORDERS', 3005),",
    );
    expect(read('shell', 'k8s/ingress/ingress.yaml')).toContain(
      'backend: { service: { name: acme-orders-bff, port: { number: 80 } } }',
    );
    expect(read('shell', 'src/modules/registry.ts')).toContain(
      "import { ordersModule } from '@acme/orders-web';",
    );
    expect(read('shell', 'src/app.css')).toContain('@acme/orders-web/dist');
    expect(JSON.parse(read('shell', 'package.json')).dependencies['@acme/orders-web']).toBe(
      'npm:@acme/acme-orders-web@0.1.0',
    );
  });

  it('un <id>-web nuevo nace como MFE vacío listo para knx:crud, sin restos', () => {
    const { repos } = acme();
    expect(repos.map((r) => r.name)).toContain('acme-orders-web');
    const pkg = JSON.parse(read('orders-web', 'package.json'));
    expect(pkg).toMatchObject({ name: '@acme/acme-orders-web', version: '0.1.0' });
    expect(pkg.devDependencies[`@${B}/ui`]).toMatch(new RegExp(`^npm:@${O}/${B}-ui@`));
    expect(read('orders-web', 'src/module.tsx')).toContain('export const ordersModule');
    expect(read('orders-web', 'src/generated/index.ts')).toContain('knx:generated');
    expect(existsSync(join(dest, 'acme-orders-web', '.github/workflows/mfe-notify.yml'))).toBe(
      true,
    );
    expect(JSON.parse(read('orders-web', 'platform.config.json')).module).toBe('orders-web');
    expect(findLeftovers(readTree(join(dest, 'acme-orders-web')), { consume: true })).toEqual([]);
  });

  it('rutas de insumos con el nombre del ecosistema: no son restos y se guardan relativas al repo', () => {
    const tokens = join(root, `${B}-insumos`, 'tokens.json');
    put(
      root,
      `${B}-insumos/tokens.json`,
      JSON.stringify({ color: { primary: { $value: '#1d4ed8', $type: 'color' } } }),
    );
    instantiate(
      options({
        modules: 'shell,auth-bff',
        brandTokens: tokens,
        mode: 'fork',
        strict: true,
        available: ALL,
      }),
    );
    const cfg = JSON.parse(read('shell', 'platform.config.json'));
    expect(cfg.choices.brand.tokens).toBe(`../../../${B}-insumos/tokens.json`);
    expect(read('shell', 'docs/decisiones-instalacion.md')).not.toContain(B);
    expect(existsSync(join(dest, 'acme-shell', 'brand', 'brand.json'))).toBe(true);
  });

  it('--add-web y --add-proxy-bff agregan módulos a una instancia y los cablean en el shell', () => {
    run({ modules: 'shell,auth-bff' });
    const platformRoot = join(src, `${B}-platform`);
    const web = addWeb({ addWeb: 'billing', dest, noGit: true, available: ALL }, { platformRoot });
    expect(web.repo.name).toBe('acme-billing-web');
    expect(web.shell.sort()).toEqual([
      'acme-shell/package.json',
      'acme-shell/src/app.css',
      'acme-shell/src/modules/registry.ts',
    ]);
    expect(read('billing-web', 'src/module.tsx')).toContain('billingModule');
    const bff = addProxyBff(
      {
        addProxyBff: 'billing',
        upstream: 'https://billing.example.test',
        dest,
        noGit: true,
        available: ALL,
      },
      { platformRoot },
    );
    expect(bff.shell.sort()).toEqual([
      'acme-shell/k8s/ingress/ingress.yaml',
      'acme-shell/vite.config.ts',
    ]);
    expect(read('billing-bff', '.env.template')).toMatch(/^PORT=3005$/m);
    expect(read('shell', 'vite.config.ts')).toContain("target('DEV_PROXY_BILLING', 3005)");
    expect(() =>
      addWeb({ addWeb: 'billing', dest, noGit: true, available: ALL }, { platformRoot }),
    ).toThrow(/ya existe/);
    expect(() =>
      addWeb({ addWeb: 'crm', dest, noGit: true, available: ALL }, { platformRoot }),
    ).toThrow(/ecosistema/);
  });
});
