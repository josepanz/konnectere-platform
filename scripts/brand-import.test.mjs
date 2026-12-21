import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { importBrand, parseArgs } from './knx-brand.mjs';
import {
  contrastRatio,
  detectFormat,
  guessToken,
  normalizeKey,
  parseColor,
  validateBrand,
} from './lib/brand-import.mjs';

const fixture = (name) =>
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'fixtures/brand', `${name}.json`),
      'utf8',
    ),
  );
const META = { id: 'acme', name: 'Acme' };

describe('detección de formato', () => {
  it.each([
    ['w3c', 'w3c'],
    ['style-dictionary', 'style-dictionary'],
    ['tokens-studio', 'tokens-studio'],
  ])('%s', (file, expected) => {
    expect(detectFormat(fixture(file))).toBe(expected);
  });
  it('rechaza documentos sin tokens', () => {
    expect(() => detectFormat({ a: { b: 1 } })).toThrow(/no se reconocen tokens/);
    expect(() => detectFormat([])).toThrow(/objeto/);
  });
});

describe('W3C Design Tokens', () => {
  const { brand, report, format } = importBrand(fixture('w3c'), META);
  it('resuelve alias, objetos de color y mapea light/dark', () => {
    expect(format).toBe('w3c');
    expect(brand.light).toMatchObject({
      primary: '#2563eb',
      'primary-foreground': '#ffffff',
      background: '#ffffff',
      foreground: '#0f172a',
      destructive: 'hsl(0 72% 40%)',
      border: '#e2e8f0',
    });
    expect(brand.dark).toMatchObject({
      background: '#0b1220',
      foreground: '#f8fafc',
      primary: '#93c5fd',
      'primary-foreground': '#0b1220',
    });
  });
  it('convierte dimensiones, familias y sombras compuestas', () => {
    expect(brand.base).toEqual({
      radius: '0.5rem',
      'font-sans': 'Inter, "Helvetica Neue", sans-serif',
      'shadow-md': '0px 4px 12px 0px rgba(15, 23, 42, 0.12)',
    });
  });
  it('reporta lo no mapeado con sugerencia y avisa del contraste', () => {
    expect(report.unmapped.map((u) => u.path)).toEqual(
      expect.arrayContaining(['color.blue.500', 'color.blue.300', 'color.gradient-hero']),
    );
    expect(report.unmapped.find((u) => u.path === 'color.gradient-hero')?.reason).toMatch(
      /sin coincidencia/,
    );
    // danger (hsl 0 72% 40%) no tiene destructive-foreground: se sugiere uno.
    expect(report.suggestions).toContainEqual(
      expect.objectContaining({ mode: 'light', token: 'destructive-foreground', value: '#ffffff' }),
    );
    expect(brand.id).toBe('acme');
  });
});

describe('Style Dictionary', () => {
  it('mapea sinónimos, oklch/rgb, referencias y tipografías', () => {
    const { brand, report } = importBrand(fixture('style-dictionary'), META);
    expect(brand.light).toMatchObject({
      background: '#ffffff',
      foreground: '#111827',
      primary: 'oklch(0.55 0.2 260)',
      'primary-foreground': '#ffffff',
      destructive: 'rgb(185, 28, 28)',
      'destructive-foreground': '#ffffff',
      border: '#e5e7eb',
    });
    expect(brand.dark).toMatchObject({
      background: '#0b0f19',
      foreground: '#f3f4f6',
      primary: 'oklch(0.7 0.15 260)',
    });
    expect(brand.base).toEqual({
      radius: '8px',
      'font-sans': 'Inter, system-ui, sans-serif',
      'font-mono': '"JetBrains Mono", monospace',
    });
    expect(report.unmapped.map((u) => u.path)).toContain('illustration.accent-blob');
    expect(report.warnings.join()).not.toMatch(/AA/);
  });
});

describe('Tokens Studio', () => {
  it('resuelve referencias entre conjuntos y separa light/dark por conjunto', () => {
    const { brand, format } = importBrand(fixture('tokens-studio'), META);
    expect(format).toBe('tokens-studio');
    expect(brand.light).toEqual({
      primary: '#2563eb',
      'primary-foreground': '#ffffff',
      background: '#ffffff',
      foreground: '#0b1220',
    });
    expect(brand.dark).toEqual({
      primary: '#93c5fd',
      'primary-foreground': '#0b1220',
      background: '#0b1220',
      foreground: '#ffffff',
    });
    expect(brand.base).toMatchObject({
      radius: '10px',
      'font-sans': 'Inter',
      'shadow-md': '0px 2px 8px 0px #00000020',
    });
  });
});

describe('mapeo forzado, contraste y validación', () => {
  it('--map fuerza destinos (incluido el modo) y marca los tokens como forced', () => {
    const { brand, report } = importBrand(fixture('w3c'), {
      ...META,
      map: { 'color.gradient-hero': 'dark.accent', 'color.blue.500': 'ring' },
    });
    expect(brand.dark.accent).toBe('#ff00aa');
    expect(brand.light.ring).toBe('#2563eb');
    expect(
      report.mapped
        .filter((m) => m.forced)
        .map((m) => m.to)
        .sort(),
    ).toEqual(['accent', 'ring']);
  });

  it('advierte contraste menor a AA y --strict lo convierte en error', () => {
    const doc = {
      color: {
        primary: { $value: '#93c5fd', $type: 'color' },
        'primary-foreground': { $value: '#ffffff', $type: 'color' },
      },
    };
    const { report } = importBrand(doc, META);
    expect(report.warnings.join()).toMatch(/primary\/primary-foreground = 1\.\d+:1, menor a AA/);
    expect(() => importBrand(doc, { ...META, strict: true })).toThrow(/--strict/);
  });

  it('--fill-foreground completa el texto sobre color con el mejor contraste', () => {
    const doc = { color: { primary: { $value: '#1d4ed8', $type: 'color' } } };
    expect(importBrand(doc, META).brand.light).toEqual({ primary: '#1d4ed8' });
    expect(importBrand(doc, { ...META, fillForeground: true }).brand.light).toEqual({
      primary: '#1d4ed8',
      'primary-foreground': '#ffffff',
    });
  });

  it('valida como brandFromConfig: id, tokens desconocidos y valores inseguros', () => {
    expect(validateBrand({ id: 'Bad Id', name: '' })).toHaveLength(2);
    expect(validateBrand({ id: 'a', name: 'A', light: { primary: 'red' } })[0]).toMatch(
      /valor no permitido/,
    );
    expect(validateBrand({ id: 'a', name: 'A', light: { nope: '#fff' } })[0]).toMatch(
      /token conocido/,
    );
    expect(validateBrand({ id: 'a', name: 'A', base: { radius: 'url(x)' } })[0]).toMatch(
      /valor no permitido/,
    );
    expect(() => importBrand(fixture('w3c'), {})).toThrow(/"id"/);
    expect(() =>
      importBrand({ color: { primary: { $value: 'red', $type: 'color' } } }, META),
    ).toThrow(/valor no permitido/);
  });

  it('referencias rotas o circulares quedan como no mapeadas con el motivo', () => {
    const { report } = importBrand(
      {
        color: {
          primary: { $value: '{color.nope}', $type: 'color' },
          a: { $value: '{color.b}' },
          b: { $value: '{color.a}' },
          ok: { $value: '#fff' },
        },
      },
      { ...META, format: 'w3c' },
    );
    expect(report.unmapped.map((u) => u.reason).join('|')).toMatch(/sin resolver/);
    expect(report.unmapped.map((u) => u.reason).join('|')).toMatch(/circular/);
  });

  it('--format fuerza el formato', () => {
    expect(() => importBrand(fixture('w3c'), { ...META, format: 'xml' })).toThrow(
      /formato inválido/,
    );
  });
});

describe('utilidades de color y nombres', () => {
  it('parseColor y contraste WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 5);
    expect(contrastRatio('oklch(0.2 0 0)', 'hsl(0 0% 100%)')).toBeGreaterThan(12);
    expect(contrastRatio('rgb(0 0 0)', 'nope')).toBeUndefined();
    expect(parseColor('#ff000080')).toBeDefined();
  });
  it('normalizeKey y guessToken', () => {
    expect(normalizeKey(['Color', 'Brand', 'OnPrimary'])).toBe('brand-on-primary');
    expect(guessToken(['color', 'surface'])).toBe('background');
    expect(guessToken(['color', 'onPrimary'])).toBe('primary-foreground');
    expect(guessToken(['color', 'danger', 'contrast'])).toBe('destructive-foreground');
    expect(guessToken(['x', 'unknown'])).toBeUndefined();
  });
  it('parseArgs', () => {
    expect(parseArgs(['import', 't.json', '--id', 'acme', '--strict'])).toEqual({
      command: 'import',
      file: 't.json',
      id: 'acme',
      strict: true,
    });
    expect(() => parseArgs(['import', 't.json', '--zz'])).toThrow(/desconocido/);
    expect(() => parseArgs(['import', 't.json', '--id'])).toThrow(/requiere un valor/);
  });
});
