#!/usr/bin/env node
// Fija la misma versión en todos los packages/*/package.json (lockstep). Uso: set-version.mjs <version>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error('Uso: set-version.mjs <semver>');
  process.exit(2);
}
const root = new URL('../packages/', import.meta.url);
for (const dir of readdirSync(root)) {
  const file = join(root.pathname.replace(/^\/([A-Za-z]:)/, '$1'), dir, 'package.json');
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  pkg.version = version;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  console.log(`${pkg.name} -> ${version}`);
}
