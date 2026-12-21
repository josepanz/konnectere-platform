import { expect, type Page } from '@playwright/test';

export interface A11yIssue {
  rule: string;
  /** Descripción corta del elemento (tag, id, texto). */
  target: string;
}

/**
 * Chequeos básicos de accesibilidad que corren en el navegador sin dependencias: `lang` en `<html>`, `<title>` no vacío,
 * un único `main`, imágenes con `alt`, botones/enlaces con nombre accesible y controles de formulario con label. No
 * reemplaza a axe: es la red mínima que se puede exigir en todos los tests.
 */
export function basicA11yScan(): A11yIssue[] {
  const issues: A11yIssue[] = [];
  const describe = (el: Element): string => {
    const id = el.id ? `#${el.id}` : '';
    const text = (el.textContent ?? '').trim().slice(0, 40);
    const suffix = text ? ` "${text}"` : '';
    return `${el.tagName.toLowerCase()}${id}${suffix}`;
  };
  const visible = (el: Element): boolean => {
    const style = globalThis.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return !el.closest('[aria-hidden="true"], [hidden], [inert]');
  };
  const labelledBy = (el: Element): string =>
    (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((ref) => document.getElementById(ref)?.textContent ?? '')
      .join(' ')
      .trim();
  const accessibleName = (el: Element): string =>
    (
      el.getAttribute('aria-label') ??
      (labelledBy(el) ||
        el.textContent ||
        el.getAttribute('title') ||
        (el.querySelector('img[alt]')?.getAttribute('alt') ?? ''))
    ).trim();

  const checkDocument = (): void => {
    if (!document.documentElement.getAttribute('lang')?.trim())
      issues.push({ rule: 'html-lang', target: 'html' });
    if (!document.title.trim()) issues.push({ rule: 'document-title', target: 'title' });
    const mains = [...document.querySelectorAll('main, [role="main"]')].filter(visible);
    if (mains.length !== 1) issues.push({ rule: 'single-main', target: `${mains.length} main` });
  };
  const checkImages = (): void => {
    for (const img of document.querySelectorAll('img'))
      if (visible(img) && !img.hasAttribute('alt') && img.getAttribute('role') !== 'presentation')
        issues.push({ rule: 'image-alt', target: describe(img) });
  };
  const checkControls = (): void => {
    for (const el of document.querySelectorAll('button, a[href], [role="button"], [role="link"]'))
      if (visible(el) && !accessibleName(el))
        issues.push({ rule: 'control-name', target: describe(el) });
  };
  const hasLabel = (el: Element): boolean => {
    if (el.getAttribute('aria-label')?.trim() || labelledBy(el) || el.closest('label')) return true;
    return el.id !== '' && document.querySelector(`label[for="${CSS.escape(el.id)}"]`) !== null;
  };
  const checkForms = (): void => {
    for (const el of document.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea',
    ))
      if (visible(el) && !hasLabel(el)) issues.push({ rule: 'form-label', target: describe(el) });
  };

  checkDocument();
  checkImages();
  checkControls();
  checkForms();
  return issues;
}

/** Corre `basicA11yScan` en la página. */
export async function scanBasicA11y(page: Page): Promise<A11yIssue[]> {
  return page.evaluate(basicA11yScan);
}

export interface A11yOptions {
  /** Reglas básicas a ignorar (p. ej. `single-main` en una pantalla de login sin layout). */
  ignore?: string[];
  /**
   * Además corre axe-core si `@axe-core/playwright` está instalado (peer opcional). `true` falla con impacto
   * `serious`/`critical`; también se puede pasar la lista de impactos que fallan.
   */
  axe?: boolean | Array<'minor' | 'moderate' | 'serious' | 'critical'>;
  /** Selector a excluir del análisis de axe (widgets de terceros). */
  exclude?: string[];
}

interface AxeResults {
  violations: Array<{ id: string; impact?: string | null; nodes: Array<{ target: unknown }> }>;
}
interface AxeBuilderLike {
  exclude(selector: string): AxeBuilderLike;
  analyze(): Promise<AxeResults>;
}
type AxeBuilderCtor = new (args: { page: Page }) => AxeBuilderLike;

async function loadAxe(): Promise<AxeBuilderCtor> {
  const specifier = '@axe-core/playwright';
  try {
    const mod = (await import(specifier)) as { default?: unknown; AxeBuilder?: unknown };
    const ctor = mod.AxeBuilder ?? mod.default;
    if (typeof ctor !== 'function') throw new Error('export inesperado');
    return ctor as AxeBuilderCtor;
  } catch (error) {
    throw new Error(
      `expectA11y({ axe }) requiere @axe-core/playwright instalado: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/** Falla el test si hay problemas básicos de accesibilidad (y, con `axe`, violaciones de axe-core). */
export async function expectA11y(page: Page, options: A11yOptions = {}): Promise<void> {
  const ignore = new Set(options.ignore ?? []);
  const basic = (await scanBasicA11y(page)).filter((issue) => !ignore.has(issue.rule));
  expect(basic, 'accesibilidad básica').toEqual([]);
  if (!options.axe) return;
  const impacts = new Set(options.axe === true ? ['serious', 'critical'] : options.axe);
  const AxeBuilder = await loadAxe();
  let builder = new AxeBuilder({ page });
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  const { violations } = await builder.analyze();
  const failing = violations
    .filter((v) => impacts.has(v.impact ?? ''))
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.length} nodo(s)`);
  expect(failing, 'axe-core').toEqual([]);
}
