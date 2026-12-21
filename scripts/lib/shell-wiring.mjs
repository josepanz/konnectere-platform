// Cableado del shell de una instancia para los módulos nuevos (`<id>-bff` proxy y `<id>-web` generados por `knx:new`):
// proxy de desarrollo de Vite (`DEV_PROXY_<ID>`), ruta del Ingress de ejemplo y registro build-time del MFE
// (`src/modules/registry.ts`, `src/app.css`, dependencia en `package.json`). Todo idempotente y sin efectos: recibe y
// devuelve texto.
import { addSource, addToRegistry, names } from '../mfe/cli.mjs';
import { INITIAL_VERSION } from './instantiate-constants.mjs';

export const VITE_CONFIG = 'vite.config.ts';
export const INGRESS = 'k8s/ingress/ingress.yaml';
export const REGISTRY = 'src/modules/registry.ts';
export const APP_CSS = 'src/app.css';
export const PACKAGE_JSON = 'package.json';

/** Primer puerto de desarrollo libre para un BFF nuevo (los del ecosistema usan 3001-3004). */
export const FIRST_NEW_PORT = 3005;
const TARGET = /target\('DEV_PROXY_[A-Z0-9_]+',\s*(\d+)\)/g;

const envKey = (id) => `DEV_PROXY_${id.toUpperCase().replaceAll('-', '_')}`;

/** Siguiente puerto libre según las entradas `DEV_PROXY_*` del `vite.config.ts` del shell. */
export function nextDevPort(vite) {
  const ports = [...String(vite ?? '').matchAll(TARGET)].map((m) => Number(m[1]));
  return Math.max(FIRST_NEW_PORT - 1, ...ports) + 1;
}

/** Puerto ya asignado a `/api/<id>` en el proxy de Vite (o `undefined`). */
export function devPortOf(vite, id) {
  const re = new RegExp(`'/api/${id}':\\s*target\\('DEV_PROXY_[A-Z0-9_]+',\\s*(\\d+)\\)`);
  const m = re.exec(String(vite ?? ''));
  return m ? Number(m[1]) : undefined;
}

/** Agrega `'/api/<id>': target('DEV_PROXY_<ID>', <port>)` después de la última entrada del proxy de Vite. */
export function addDevProxy(vite, id, port) {
  if (devPortOf(vite, id) !== undefined) return vite;
  const lines = vite.split('\n');
  let last = -1;
  lines.forEach((line, i) => {
    if (/target\('DEV_PROXY_/.test(line)) last = i;
  });
  if (last < 0) return vite;
  const indent = /^\s*/.exec(lines[last])[0];
  lines.splice(last + 1, 0, `${indent}'/api/${id}': target('${envKey(id)}', ${port}),`);
  return lines.join('\n');
}

/** Agrega al Ingress de ejemplo la ruta `/api/<id>` hacia el Service `<service>` (antes de la ruta `/` del shell). */
export function addIngressPath(ingress, id, service) {
  if (new RegExp(`- path: /api/${id}\\s*$`, 'm').test(ingress)) return ingress;
  const lines = ingress.split('\n');
  const root = lines.findIndex((l) => /^\s*- path: \/\s*$/.test(l));
  if (root < 0) return ingress;
  const indent = /^\s*/.exec(lines[root])[0];
  lines.splice(
    root,
    0,
    `${indent}- path: /api/${id}`,
    `${indent}  pathType: Prefix`,
    `${indent}  backend: { service: { name: ${service}, port: { number: 80 } } }`,
  );
  return lines.join('\n');
}

/** Registra el MFE `<id>-web` de la instancia (import + manifest, `@source` de Tailwind y la dependencia por alias). */
export function registerWeb(files, id, config) {
  const n = names(id, config);
  const out = { ...files };
  if (out[REGISTRY] !== undefined) out[REGISTRY] = addToRegistry(out[REGISTRY], n);
  if (out[APP_CSS] !== undefined) out[APP_CSS] = addSource(out[APP_CSS], n.alias);
  if (out[PACKAGE_JSON] !== undefined) {
    const pkg = JSON.parse(out[PACKAGE_JSON]);
    pkg.dependencies ??= {};
    if (!pkg.dependencies[n.alias]) {
      pkg.dependencies[n.alias] = `npm:${n.pkg}@${INITIAL_VERSION}`;
      pkg.dependencies = Object.fromEntries(
        Object.entries(pkg.dependencies).sort(([a], [b]) => a.localeCompare(b)),
      );
      out[PACKAGE_JSON] = `${JSON.stringify(pkg, null, 2)}\n`;
    }
  }
  return out;
}

/**
 * Cablea en el shell los módulos nuevos. `files`: { rel: texto } con (al menos) los archivos que se tocan; `bffs`: ids
 * (`orders`) de BFF proxy nuevos con su puerto opcional; `webs`: ids de MFE nuevos. Devuelve `{ files, ports }` (solo
 * los archivos cambiados y el puerto de desarrollo de cada BFF).
 */
export function wireShell(files, { bffs = [], webs = [], config }) {
  let next = { ...files };
  const ports = {};
  for (const { id, port } of bffs) {
    const vite = next[VITE_CONFIG];
    if (vite !== undefined) {
      ports[id] = devPortOf(vite, id) ?? port ?? nextDevPort(vite);
      next[VITE_CONFIG] = addDevProxy(vite, id, ports[id]);
    }
    if (next[INGRESS] !== undefined)
      next[INGRESS] = addIngressPath(next[INGRESS], id, `${config.name}-${id}-bff`);
  }
  for (const id of webs) next = registerWeb(next, id, config);
  const changed = Object.fromEntries(Object.entries(next).filter(([rel, t]) => files[rel] !== t));
  return { files: changed, ports };
}
