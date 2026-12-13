import { describe, expect, it } from 'vitest';
import {
  anchorHeadings,
  countPdfPages,
  extractMermaidBlocks,
  headingSlug,
  rewriteRepoLinks,
} from './build-pdf.mjs';

describe('headingSlug', () => {
  it('sigue la regla de GitHub: minúsculas, sin signos y espacios a guiones', () => {
    expect(headingSlug('Visión y arquitectura')).toBe('visión-y-arquitectura');
    expect(headingSlug('CI/CD en GitHub')).toBe('cicd-en-github');
    expect(headingSlug('Seguridad en CI: job security y toggles')).toBe(
      'seguridad-en-ci-job-security-y-toggles',
    );
  });
});

describe('extractMermaidBlocks', () => {
  it('devuelve solo los bloques mermaid, en orden', () => {
    const md = [
      'texto',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '```ts',
      'const x = 1;',
      '```',
      '```mermaid',
      'graph TD',
      '```',
    ].join('\n');
    const blocks = extractMermaidBlocks(md);
    expect(blocks.map((b) => b.code)).toEqual(['flowchart LR\n  A --> B\n', 'graph TD\n']);
  });
});

describe('anchorHeadings', () => {
  it('ancla los encabezados y reescribe los enlaces internos a esas anclas', () => {
    const md = [
      '## Índice',
      '- [Visión](#visión-y-arquitectura)',
      '## Visión y arquitectura',
      '### Detalle',
    ].join('\n');
    const out = anchorHeadings(md);
    expect(out).toContain('<a id="sec-2"></a>\n\n## Visión y arquitectura');
    expect(out).toContain('<a id="sec-3"></a>\n\n### Detalle');
    expect(out).toContain('- [Visión](#sec-2)');
  });

  it('no toca encabezados dentro de bloques de código', () => {
    const md = ['```bash', '# comentario', '```', '## Real'].join('\n');
    const out = anchorHeadings(md);
    expect(out).toContain('# comentario');
    expect(out).not.toContain('<a id="sec-1"></a>\n\n# comentario');
    expect(out).toContain('<a id="sec-1"></a>\n\n## Real');
  });
});

describe('rewriteRepoLinks', () => {
  it('convierte enlaces relativos del repo a su URL en GitHub y deja los absolutos y las anclas', () => {
    const md =
      '[ADR](../adr/0014-x.md) [tpl](../../templates/docker/Dockerfile.bff) [web](https://example.com) [s](#sec-1)';
    const out = rewriteRepoLinks(md, 'docs/guia');
    expect(out).toContain(
      '(https://github.com/josepanz/konnectere-platform/blob/develop/docs/adr/0014-x.md)',
    );
    expect(out).toContain(
      '(https://github.com/josepanz/konnectere-platform/blob/develop/templates/docker/Dockerfile.bff)',
    );
    expect(out).toContain('(https://example.com)');
    expect(out).toContain('(#sec-1)');
  });
});

describe('countPdfPages', () => {
  it('cuenta objetos /Page y no /Pages', () => {
    const pdf = Buffer.from(
      '1 0 obj << /Type /Pages /Count 2 >> endobj 2 0 obj << /Type /Page >> 3 0 obj << /Type/Page >>',
    );
    expect(countPdfPages(pdf)).toBe(2);
  });
});
