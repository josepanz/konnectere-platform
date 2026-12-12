import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  globToRegExp,
  MARKER,
  measure,
  measureEntry,
  renderMarkdown,
  validateBudget,
} from './check-bundle-size.mjs';

describe('globToRegExp', () => {
  it('soporta *, ** y llaves', () => {
    expect(globToRegExp('assets/*.js').test('assets/a.js')).toBe(true);
    expect(globToRegExp('assets/*.js').test('assets/x/a.js')).toBe(false);
    expect(globToRegExp('**/*.css').test('a/b/c.css')).toBe(true);
    expect(globToRegExp('**/*.css').test('c.css')).toBe(true);
    expect(globToRegExp('*.{js,mjs}').test('a.mjs')).toBe(true);
    expect(globToRegExp('*.{js,mjs}').test('a.cjs')).toBe(false);
    expect(globToRegExp('remoteEntry.js').test('remoteEntryXjs')).toBe(false);
  });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'knx-bundle-'));
  mkdirSync(join(root, 'dist', 'assets'), { recursive: true });
  writeFileSync(join(root, 'dist', 'assets', 'index.js'), 'console.log("hola");\n'.repeat(500));
  writeFileSync(join(root, 'dist', 'assets', 'index.css'), 'a{color:red}\n'.repeat(200));
  writeFileSync(join(root, 'dist', 'remoteEntry.js'), 'export default 1;\n'.repeat(50));
  return root;
}

describe('measure', () => {
  it('mide gzip y brotli por entrada y respeta exclude', () => {
    const result = measure(
      {
        entries: [
          { name: 'js', include: ['assets/*.js'], gzipKb: 50, brotliKb: 50 },
          { name: 'remote', include: ['remoteEntry.js'], gzipKb: 5 },
          { name: 'todo-menos-css', include: ['**/*'], exclude: ['**/*.css'] },
        ],
      },
      fixture(),
    );
    expect(result.ok).toBe(true);
    expect(result.entries[0].files).toEqual(['assets/index.js']);
    expect(result.entries[0].gzipKb).toBeGreaterThan(0);
    expect(result.entries[0].brotliKb).toBeLessThanOrEqual(result.entries[0].gzipKb);
    expect(result.entries[2].files).not.toContain('assets/index.css');
  });

  it('falla si excede el presupuesto', () => {
    const result = measure(
      { entries: [{ name: 'js', include: ['assets/*.js'], gzipKb: 0.01 }] },
      fixture(),
    );
    expect(result.ok).toBe(false);
    expect(result.entries[0].ok).toBe(false);
  });

  it('falla si el patrón no encuentra archivos, salvo optional', () => {
    const root = fixture();
    expect(measure({ entries: [{ name: 'x', include: ['nada/*.js'] }] }, root).ok).toBe(false);
    expect(
      measure({ entries: [{ name: 'x', include: ['nada/*.js'], optional: true }] }, root).ok,
    ).toBe(true);
  });

  it('rechaza presupuestos inválidos', () => {
    expect(() => validateBudget({})).toThrow(/entries/);
    expect(() => validateBudget({ entries: [{ name: 'x' }] })).toThrow(/include/);
  });
});

describe('renderMarkdown', () => {
  const current = {
    entries: [
      measureEntry({ name: 'js', include: ['a.js'], gzipKb: 1 }, [], () => Buffer.alloc(0)),
    ],
  };
  it('incluye el marcador y la diferencia contra la base', () => {
    const result = {
      entries: [
        {
          name: 'js',
          gzipKb: 12.5,
          brotliKb: 10,
          limits: { gzipKb: 20, brotliKb: null },
          ok: true,
        },
      ],
    };
    const base = { entries: [{ name: 'js', gzipKb: 10, brotliKb: 10.5 }] };
    const md = renderMarkdown(result, base);
    expect(md).toContain(MARKER);
    expect(md).toContain('| js | 12.50 | +2.50 | 10.00 | -0.50 | 20 / - | OK |');
    expect(current.entries[0].empty).toBe(true);
  });

  it('marca n/d sin base', () => {
    const md = renderMarkdown({
      entries: [{ name: 'js', gzipKb: 1, brotliKb: 1, limits: {}, ok: false }],
    });
    expect(md).toContain('n/d');
    expect(md).toContain('EXCEDE');
  });
});
