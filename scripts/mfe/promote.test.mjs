import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PRESERVED, planPromotion, promote } from './promote.mjs';

const work = mkdtempSync(join(tmpdir(), 'promote-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const git = (cwd, ...args) => {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout.trim();
};
const put = (cwd, file, text) => {
  mkdirSync(join(cwd, file, '..'), { recursive: true });
  writeFileSync(join(cwd, file), text);
};

/** Origin bare + clon con develop/qa/master que difieren en los 3 archivos conservados y en src/app.txt. */
function fixture() {
  const origin = join(work, `origin-${Math.random().toString(36).slice(2)}.git`);
  const clone = origin.replace('.git', '-clone');
  git(work, 'init', '--quiet', '--bare', '-b', 'master', origin);
  git(work, 'clone', '--quiet', origin, clone);
  git(clone, 'config', 'user.email', 't@t');
  git(clone, 'config', 'user.name', 't');
  git(clone, 'config', 'core.autocrlf', 'false');
  git(clone, 'checkout', '--quiet', '-b', 'master');
  PRESERVED.forEach((f) => put(clone, f, 'base\n'));
  put(clone, 'src/app.txt', 'base\n');
  git(clone, 'add', '-A');
  git(clone, 'commit', '--quiet', '-m', 'base');
  git(clone, 'push', '--quiet', 'origin', 'master');
  for (const b of ['qa', 'develop']) {
    git(clone, 'checkout', '--quiet', '-b', b, 'master');
    PRESERVED.forEach((f) => put(clone, f, `${b}\n`));
    git(clone, 'commit', '--quiet', '-am', `${b} propios`);
    git(clone, 'push', '--quiet', 'origin', b);
  }
  git(clone, 'checkout', '--quiet', 'develop');
  put(clone, 'src/app.txt', 'cambio en develop\n');
  put(clone, 'src/nuevo.txt', 'nuevo\n');
  PRESERVED.forEach((f) => put(clone, f, 'develop con beta\n'));
  git(clone, 'add', '-A');
  git(clone, 'commit', '--quiet', '-m', 'feature');
  git(clone, 'push', '--quiet', 'origin', 'develop');
  return clone;
}

describe('planPromotion', () => {
  it('acepta promoción y back-merge, rechaza el resto', () => {
    expect(planPromotion('develop', 'qa').branch).toBe('prom/develop-to-qa');
    expect(planPromotion('qa', 'master').title).toContain('qa a master');
    expect(planPromotion('master', 'qa').branch).toBe('prom/master-to-qa');
    expect(planPromotion('qa', 'develop').branch).toBe('prom/qa-to-develop');
    expect(() => planPromotion('develop', 'master')).toThrow(/no soportada/);
  });
});

describe('promote', () => {
  it('trae el código del origen y conserva package.json, lock y CHANGELOG del destino', () => {
    const clone = fixture();
    const result = promote({ cwd: clone, from: 'develop', to: 'qa' });
    expect(result.changed).toBe(true);
    expect(readFileSync(join(clone, 'src/app.txt'), 'utf8')).toBe('cambio en develop\n');
    expect(readFileSync(join(clone, 'src/nuevo.txt'), 'utf8')).toBe('nuevo\n');
    for (const f of PRESERVED) expect(readFileSync(join(clone, f), 'utf8')).toBe('qa\n');
    expect(git(clone, 'diff', '--name-only', 'origin/qa', 'HEAD').split('\n').sort()).toEqual([
      'src/app.txt',
      'src/nuevo.txt',
    ]);
    expect(git(clone, 'log', '-1', '--format=%P').split(' ')).toHaveLength(2);
    expect(git(clone, 'ls-remote', '--heads', 'origin', 'prom/develop-to-qa')).not.toBe('');
  });

  it('sin cambios más allá de los conservados no abre nada', () => {
    const clone = fixture();
    git(clone, 'checkout', '--quiet', 'develop');
    git(clone, 'reset', '--quiet', '--hard', 'origin/qa');
    git(clone, 'push', '--quiet', '--force', 'origin', 'develop');
    PRESERVED.forEach((f) => put(clone, f, 'solo versiones\n'));
    git(clone, 'commit', '--quiet', '-am', 'solo versiones');
    git(clone, 'push', '--quiet', 'origin', 'develop');
    const messages = [];
    const result = promote({ cwd: clone, from: 'develop', to: 'qa', log: (m) => messages.push(m) });
    expect(result.changed).toBe(false);
    expect(messages[0]).toContain('nada que promover');
  });

  it('falla ante conflictos en archivos no conservados', () => {
    const clone = fixture();
    git(clone, 'checkout', '--quiet', 'qa');
    put(clone, 'src/app.txt', 'cambio en qa\n');
    git(clone, 'commit', '--quiet', '-am', 'qa toca app');
    git(clone, 'push', '--quiet', 'origin', 'qa');
    expect(() => promote({ cwd: clone, from: 'develop', to: 'qa' })).toThrow(/conflictos/);
  });
});
