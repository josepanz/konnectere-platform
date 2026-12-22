// Salida en memoria de cada repo de una instancia: plantilla de BFF proxy, MFE vacío o copia renombrada del origen,
// más `platform.config.json`, decisiones y CHANGELOG. Sin efectos en disco (los escribe `instantiate.mjs`).
import { readFileSync } from 'node:fs';
import { planSync } from '../sync-templates.mjs';
import {
  cookieEnv,
  patchConfigMap,
  proxyEnv,
  renderDecisions,
  renderEnvTemplate,
} from './choices.mjs';
import { CONFIG_OUT, INITIAL_VERSION } from './instantiate-constants.mjs';
import {
  configFile,
  listSourceFiles,
  transformPackageJson,
  transformRepo,
} from './instantiate-files.mjs';
import { devPortOf, nextDevPort } from './shell-wiring.mjs';

/** Repo de un BFF proxy: esqueleto de `templates/bff-proxy` + plantillas de repo (CI, k8s, docs), sin copiar nada del origen. */
export function proxyRepoOutput(repo, ctx) {
  const apiModule = repo.module.replace(/-bff$/, '');
  const { files } = planSync({
    target: repo.dir,
    kind: 'bff',
    name: repo.name,
    module: apiModule,
    proxy: true,
    virtual: true,
    config: ctx.config,
  });
  const output = files.map(({ rel, content }) => ({
    rel,
    data: Buffer.from(content, 'utf8'),
    binary: false,
  }));
  const pkg = output.find((f) => f.rel === 'package.json');
  if (pkg) {
    const fixed = JSON.parse(
      transformPackageJson(pkg.data.toString('utf8'), { ...ctx, removedAliases: new Set() }, repo),
    );
    fixed.version = INITIAL_VERSION;
    pkg.data = Buffer.from(`${JSON.stringify(fixed, null, 2)}\n`);
  }
  const bff = ctx.choices.bffs[repo.module];
  // .env.template de la plantilla (servidor, sesión, proxy) + el bloque administrado con el upstream y el modo M2M.
  const envFile = output.find((f) => f.rel === '.env.template');
  let base = envFile ? envFile.data.toString('utf8') : '';
  const port = ctx.devPorts?.[repo.module];
  if (port) base = base.replace(/^PORT=.*$/m, `PORT=${port}`);
  const env = Buffer.from(renderEnvTemplate(base, proxyEnv(bff, ctx.choices, repo.module)));
  if (envFile) envFile.data = env;
  else output.push({ rel: '.env.template', data: env, binary: false });
  const map = output.find((f) => f.rel === 'k8s/base/configmap.yaml');
  if (map)
    map.data = Buffer.from(patchConfigMap(map.data.toString('utf8'), cookieEnv(ctx.choices)));
  output.push(...configAndDocs(output, repo, ctx));
  return output;
}

/** Repo de un MFE nuevo: esqueleto de `templates/mfe-web` + plantillas de repo web (CI, Docker, k8s, MFE notify). */
export function webRepoOutput(repo, ctx) {
  const { files } = planSync({
    target: repo.dir,
    kind: 'web',
    mfe: true,
    scaffold: true,
    name: repo.name,
    module: repo.module.replace(/-web$/, ''),
    virtual: true,
    config: ctx.config,
  });
  const output = files.map(({ rel, content }) => ({
    rel,
    data: Buffer.from(content, 'utf8'),
    binary: false,
  }));
  const pkg = output.find((f) => f.rel === 'package.json');
  if (pkg) {
    const fixed = JSON.parse(
      transformPackageJson(pkg.data.toString('utf8'), { ...ctx, removedAliases: new Set() }, repo),
    );
    fixed.version = INITIAL_VERSION;
    pkg.data = Buffer.from(`${JSON.stringify(fixed, null, 2)}\n`);
  }
  output.push(...configAndDocs(output, repo, ctx));
  return output;
}

/** Salida de un repo: plantilla (proxy o MFE nuevo) o copia renombrada del origen. */
export function repoOutput(repo, ctx) {
  if (repo.proxy) return proxyRepoOutput(repo, ctx);
  if (repo.scaffold) return webRepoOutput(repo, ctx);
  const files = listSourceFiles(repo.source, { platform: repo.module === 'platform' }).map((f) => ({
    ...f,
    data: readFileSync(f.abs),
  }));
  return transformRepo({ repo, files, ctx });
}

/** Puertos de desarrollo de los BFF proxy (los del proxy de Vite del shell si ya existen; si no, desde 3005). */
export function assignDevPorts(choices, selected, vite = '') {
  const ports = {};
  let next = nextDevPort(vite);
  for (const [m, b] of Object.entries(choices?.bffs ?? {})) {
    if (b.mode !== 'proxy' || !selected.includes(m)) continue;
    const known = devPortOf(vite, m.replace(/-bff$/, ''));
    if (known === undefined) {
      ports[m] = next;
      next += 1;
    } else ports[m] = known;
  }
  return ports;
}

function configAndDocs(output, repo, ctx) {
  const data = (text) => Buffer.from(text, 'utf8');
  return [
    {
      rel: CONFIG_OUT,
      data: data(`${JSON.stringify(configFile(ctx, repo.module), null, 2)}\n`),
      binary: false,
    },
    {
      rel: 'docs/decisiones-instalacion.md',
      data: data(renderDecisions(ctx.choices, { name: ctx.config.name, mode: ctx.mode })),
      binary: false,
    },
    {
      rel: 'CHANGELOG.md',
      data: data('# Changelog\n\nLas versiones y notas las genera semantic-release.\n'),
      binary: false,
    },
  ];
}
