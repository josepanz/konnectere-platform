#!/usr/bin/env node
// Publica a GitHub Packages con reintento y backoff exponencial.
// Motivo: en el PRIMER release de un paquete nuevo, master/qa/develop publican a la vez y GitHub responde
// 409 (el paquete se está creando). Con reintento la segunda tentativa ya ve el paquete creado.
// Uso: publish-with-retry.mjs <dist-tag> [--recursive] [--attempts N] [--base-delay-ms N]
//   --recursive  publica packages/* del workspace (`pnpm -r --filter "./packages/*" publish`).
// Los paquetes con "private": true no se publican (apps web/bff): sin --recursive lo comprueba este script
// sobre el package.json del cwd; con --recursive lo hace `pnpm -r publish`, que omite los private.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const RETRYABLE = /\b(409|429|500|502|503|504)\b|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up/i;

export function isRetryable(output) {
  return RETRYABLE.test(output);
}

export function backoffMs(attempt, baseMs) {
  return baseMs * 2 ** (attempt - 1);
}

function parse(argv) {
  const opts = { tag: undefined, recursive: false, attempts: 5, baseDelayMs: 5000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--recursive') opts.recursive = true;
    else if (arg === '--attempts') opts.attempts = Number(argv[++i]);
    else if (arg === '--base-delay-ms') opts.baseDelayMs = Number(argv[++i]);
    else opts.tag ??= arg;
  }
  return opts;
}

function publishArgs(opts) {
  const base = ['publish', '--no-git-checks', '--tag', opts.tag];
  return opts.recursive ? ['-r', '--filter', './packages/*', ...base] : base;
}

async function main() {
  const opts = parse(process.argv.slice(2));
  if (!opts.tag) {
    console.error('Uso: publish-with-retry.mjs <dist-tag> [--recursive]');
    process.exit(2);
  }
  if (!opts.recursive && JSON.parse(readFileSync('package.json', 'utf8')).private === true) {
    console.log('package.json es private: no se publica.');
    return;
  }
  const args = publishArgs(opts);
  for (let attempt = 1; attempt <= opts.attempts; attempt += 1) {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- herramienta de CLI de desarrollo/CI (pnpm): se resuelve por PATH a propósito (runner o equipo del dev), no se ejecuta entrada externa
    const result = spawnSync('pnpm', args, {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    if (result.status === 0) return;
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    // Reintento idempotente: un paquete ya publicado en una tentativa anterior no es un error.
    if (/previously published versions|cannot publish over/i.test(output) && attempt > 1) return;
    if (attempt === opts.attempts || !isRetryable(output)) process.exit(result.status ?? 1);
    const wait = backoffMs(attempt, opts.baseDelayMs);
    console.warn(
      `Publicación falló (intento ${attempt}/${opts.attempts}); reintento en ${wait} ms`,
    );
    await sleep(wait);
  }
}

await main();
