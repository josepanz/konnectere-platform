import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isMainModule } from './cli.js';

describe('isMainModule (el bin knx-audit imprime en Windows y con symlinks)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'knx-cli-'));
  const file = join(dir, 'cli.js');
  writeFileSync(file, '');

  it('la ruta nativa del sistema (en Windows `C:\\...`) coincide con la URL del módulo', () => {
    expect(isMainModule(pathToFileURL(file).href, file)).toBe(true);
  });

  it('con otra ruta o sin argv[1] no es el módulo principal', () => {
    expect(isMainModule(pathToFileURL(file).href, join(dir, 'otro.js'))).toBe(false);
    expect(isMainModule(pathToFileURL(file).href, undefined)).toBe(false);
  });

  it('un symlink al módulo (bin de node_modules/.bin) también cuenta', () => {
    const link = join(dir, 'link.js');
    try {
      symlinkSync(file, link);
    } catch {
      return; // sin privilegios de symlink (Windows sin modo desarrollador)
    }
    expect(isMainModule(pathToFileURL(file).href, link)).toBe(true);
  });

  it('rutas con espacios y tildes (la URL del módulo va percent-encoded)', () => {
    const odd = join(mkdtempSync(join(tmpdir(), 'knx cli ñ-')), 'cli.js');
    writeFileSync(odd, '');
    expect(isMainModule(pathToFileURL(odd).href, odd)).toBe(true);
  });
});
