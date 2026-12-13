import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { processRepo } from './apply-rulesets.mjs';
import { parseRepoArgs } from './lib/repos.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ruleset = { name: 'protect', conditions: { ref_name: { include: ['refs/heads/master'] } } };

afterEach(() => vi.restoreAllMocks());

describe('parseRepoArgs', () => {
  it('separa flags conocidos y posicionales', () => {
    expect(parseRepoArgs(['a', '--dry-run', '--all'])).toEqual({
      dryRun: true,
      all: true,
      positional: ['a'],
    });
  });
  it('rechaza flags desconocidos (typo de --dry-run)', () => {
    expect(() => parseRepoArgs(['a', '--dry-rn'])).toThrow(/--dry-rn/);
    expect(() => parseRepoArgs(['a', '-x'])).toThrow(/-x/);
  });
});

describe.each(['apply-rulesets.mjs', 'enable-security-features.mjs'])('%s CLI', (script) => {
  it('sale con 2 y no ejecuta nada ante un flag desconocido', () => {
    const res = spawnSync(process.execPath, [join(here, script), 'repo-x', '--dry-rn'], {
      encoding: 'utf8',
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain('--dry-rn');
    expect(res.stdout).not.toContain('== ');
  });
});

describe('apply-rulesets --dry-run', () => {
  const run = (existing) =>
    vi.fn((args) => {
      expect(args[0]).toBe('api');
      expect(args).not.toContain('-X');
      return { status: 0, out: JSON.stringify(existing) };
    });

  it('muestra PUT con el id si el ruleset ya existe y POST si no', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    processRepo('o/r', [ruleset], true, run([{ name: 'protect', id: 7 }]));
    processRepo('o/r', [ruleset], true, run([]));
    const lines = log.mock.calls.map((c) => c[0]);
    expect(lines.some((l) => l.includes('PUT repos/o/r/rulesets/7'))).toBe(true);
    expect(lines.some((l) => l.includes('POST repos/o/r/rulesets '))).toBe(true);
  });

  it('si no puede listar, avisa y asume POST sin escribir', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const run = vi.fn(() => ({ status: 1, out: 'HTTP 403 upgrade' }));
    expect(processRepo('o/r', [ruleset], true, run)).toBe(0);
    const lines = log.mock.calls.map((c) => c[0]);
    expect(lines.some((l) => l.includes('se asume POST'))).toBe(true);
    expect(lines.some((l) => l.includes('POST repos/o/r/rulesets'))).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
