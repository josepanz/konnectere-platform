import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ModuleSpec } from './config.js';
import type { CreateAppFn, ModuleDefinition } from './host.js';

type Importer = (url: string) => Promise<Record<string, unknown>>;
const defaultImporter: Importer = async (url) => (await import(url)) as Record<string, unknown>;

const isPath = (source: string): boolean =>
  isAbsolute(source) || source.startsWith('./') || source.startsWith('../') || source === '.';

/** Archivo de `exports["./app"]` de un BFF compilado en `dir`. */
export function appEntryOf(dir: string): string {
  const pkgFile = join(dir, 'package.json');
  if (!existsSync(pkgFile)) throw new Error(`no hay package.json en ${dir}`);
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { exports?: Record<string, unknown> };
  const entry = pkg.exports?.['./app'];
  const target =
    typeof entry === 'string'
      ? entry
      : ((entry as Record<string, unknown> | undefined)?.import ??
        (entry as Record<string, unknown> | undefined)?.default);
  if (typeof target !== 'string')
    throw new Error(`${pkgFile} no exporta "./app" (createApp): actualizar el BFF`);
  return resolve(dir, target);
}

/**
 * Resuelve el `createApp` de un módulo: `<MOD>__PACKAGE` (paquete o carpeta), si no `<modulesDir>/<id>` (imagen
 * allinone con cada BFF copiado) y si no el paquete por defecto, resuelto desde `root`.
 */
export async function loadModule(
  spec: ModuleSpec,
  { root = process.cwd(), modulesDir = 'modules', importer = defaultImporter } = {},
): Promise<ModuleDefinition> {
  let file: string;
  const local = resolve(root, modulesDir, spec.id);
  if (isPath(spec.source)) file = appEntryOf(resolve(root, spec.source));
  else if (!spec.explicitSource && existsSync(join(local, 'package.json')))
    file = appEntryOf(local);
  else {
    try {
      file = createRequire(join(root, 'package.json')).resolve(`${spec.source}/app`);
    } catch {
      throw new Error(
        `módulo ${spec.id}: no se encontró ${spec.source}/app (instalarlo, copiarlo en ${modulesDir}/${spec.id} o definir ${spec.id.toUpperCase()}__PACKAGE)`,
      );
    }
  }
  const mod = await importer(pathToFileURL(file).href);
  const createApp = mod.createApp;
  if (typeof createApp !== 'function')
    throw new Error(`módulo ${spec.id}: ${file} no exporta createApp`);
  return { id: spec.id, prefix: spec.prefix, env: spec.env, createApp: createApp as CreateAppFn };
}
