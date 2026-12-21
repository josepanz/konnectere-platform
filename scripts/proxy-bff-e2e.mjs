#!/usr/bin/env node
// Prueba de punta a punta de la plantilla `bff-proxy`: genera un BFF proxy de ejemplo en un directorio temporal, lo instala
// con las librerías de ESTE árbol (tarballs de `pnpm pack`, sin publicar nada), lo compila y corre su suite e2e, que levanta la
// app real (Nest + Express) contra un upstream falso: sesión, CSRF, allowlist, permisos, IDOR, cuerpo permitido y reenvío.
// Uso: node scripts/proxy-bff-e2e.mjs [--skip-build] [--keep]   (en CI corre después de `pnpm build`)
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planSync } from './sync-templates.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = { 'bff-kit': 'bff-kit', contracts: 'contracts', tsconfig: 'tsconfig' };

function run(cmd, args, cwd) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- herramienta de CI/desarrollo (pnpm): se resuelve por PATH a propósito
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (res.status !== 0) throw new Error(`${cmd} ${args.join(' ')} terminó con ${res.status}`);
}

/** Genera el proyecto de ejemplo en `dir` con las dependencias propias apuntando a los tarballs. */
export function generateExample(dir, tarballs) {
  const { files } = planSync({
    target: dir,
    kind: 'bff',
    name: 'acme-orders-bff',
    module: 'orders',
    proxy: true,
    virtual: true,
  });
  for (const { rel, content } of files) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = (name) => `file:${tarballs[name]}`;
  pkg.dependencies['@konnectere/bff-kit'] = file('bff-kit');
  pkg.dependencies['@konnectere/contracts'] = file('contracts');
  pkg.devDependencies['@konnectere/tsconfig'] = file('tsconfig');
  // Solo lo necesario para compilar y probar (las configs de lint/commit/release no son parte de esta prueba).
  for (const name of Object.keys(pkg.devDependencies)) {
    if (/commitlint|eslint|prettier|semantic-release|husky|lint-staged|conventional/.test(name))
      Reflect.deleteProperty(pkg.devDependencies, name);
  }
  delete pkg.prettier;
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  // Las librerías propias salen de los tarballs también como dependencias transitivas.
  writeFileSync(
    join(dir, 'pnpm-workspace.yaml'),
    [
      'overrides:',
      `  '@josepanz/konnectere-contracts': '${file('contracts')}'`,
      'allowBuilds:',
      "  '@swc/core': true",
      '  esbuild: true',
      '',
    ].join('\n'),
  );
  writeFileSync(join(dir, '.npmrc'), '');
}

function main() {
  const skipBuild = process.argv.includes('--skip-build');
  const work = mkdtempSync(join(tmpdir(), 'knx-proxy-e2e-'));
  try {
    const out = join(work, 'tarballs');
    mkdirSync(out);
    if (!skipBuild)
      for (const dir of ['contracts', 'bff-kit'])
        run('pnpm', ['--filter', `./packages/${dir}`, 'build'], ROOT);
    const tarballs = {};
    for (const dir of Object.values(PACKAGES)) {
      run('pnpm', ['pack', '--pack-destination', out], join(ROOT, 'packages', dir));
    }
    for (const file of readdirSync(out)) {
      const key = Object.keys(PACKAGES).find((k) => file.includes(`-${k}-`));
      if (key) tarballs[key] = join(out, file);
    }
    const project = join(work, 'acme-orders-bff');
    mkdirSync(project);
    generateExample(project, tarballs);
    run('pnpm', ['install', '--no-frozen-lockfile'], project);
    run('pnpm', ['build'], project);
    run('pnpm', ['test'], project);
    console.log('OK: el BFF proxy de ejemplo compila y pasa su e2e contra el upstream falso.');
  } finally {
    if (!process.argv.includes('--keep')) rmSync(work, { recursive: true, force: true });
    else console.log(`conservado en ${work}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
