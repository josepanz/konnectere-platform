#!/usr/bin/env node
// Genera docs/guia/guia-implementacion.pdf a partir de docs/guia/guia-implementacion.md.
//   1. Cada bloque ```mermaid se renderiza a SVG con @mermaid-js/mermaid-cli (Chromium de puppeteer).
//   2. Los enlaces internos (#seccion) pasan a anclas numeradas, para que funcionen dentro del PDF.
//   3. Los enlaces a archivos del repo pasan a su URL en GitHub (rama develop).
//   4. md-to-pdf renderiza el markdown resultante con Chromium.
// Uso: pnpm docs:pdf
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { mdToPdf } from 'md-to-pdf';

const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const GUIDE_DIR = 'docs/guia';
const SOURCE = join(ROOT, GUIDE_DIR, 'guia-implementacion.md');
const OUTPUT = join(ROOT, GUIDE_DIR, 'guia-implementacion.pdf');
const REPO_BLOB_URL = 'https://github.com/josepanz/konnectere-platform/blob/develop/';

const FENCE = /^(```|~~~)/;

/** Slug de encabezado con la misma regla que GitHub: minúsculas, sin signos, espacios a guiones. */
export function headingSlug(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Bloques ```mermaid de un markdown, en orden de aparición. */
export function extractMermaidBlocks(markdown) {
  const blocks = [];
  const re = /```mermaid\n([\s\S]*?)```/g;
  let match;
  while ((match = re.exec(markdown)) !== null) {
    blocks.push({ full: match[0], code: match[1] });
  }
  return blocks;
}

/**
 * Pasa los encabezados ## y ### a anclas `sec-N` y reescribe los enlaces `#slug` que apuntan a ellos.
 * Los bloques de código no se tocan.
 */
export function anchorHeadings(markdown) {
  const lines = markdown.split('\n');
  const slugToId = new Map();
  let inFence = false;
  let counter = 0;
  const withAnchors = lines.map((line) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return line;
    }
    const heading = !inFence && /^(##|###) (.+)$/.exec(line);
    if (!heading) return line;
    counter += 1;
    const id = `sec-${counter}`;
    slugToId.set(headingSlug(heading[2]), id);
    return `<a id="${id}"></a>\n\n${line}`;
  });
  const text = withAnchors.join('\n');
  return text.replace(/\]\(#([^)\s]+)\)/g, (whole, slug) => {
    const id = slugToId.get(slug);
    return id ? `](#${id})` : whole;
  });
}

/**
 * Reescribe enlaces relativos a archivos del repo (`../adr/x.md`, `../../templates/y`) a su URL en GitHub.
 * `relativeDir` es la carpeta del markdown dentro del repo.
 */
export function rewriteRepoLinks(markdown, relativeDir = GUIDE_DIR) {
  return markdown.replace(/\]\((?!https?:|mailto:|#)([^)\s]+)\)/g, (whole, target) => {
    const repoPath = posix.normalize(posix.join(relativeDir, target));
    return `](${REPO_BLOB_URL}${repoPath})`;
  });
}

/** Número de páginas de un PDF: /Count del nodo raíz del árbol de páginas (el que no tiene /Parent). */
export function countPdfPages(buffer) {
  const text = Buffer.from(buffer).toString('latin1');
  const nodes = [...text.matchAll(/\/Type\s*\/Pages\b([^>]*)>>/g)].map((m) => m[1]);
  const root = nodes.find((body) => !body.includes('/Parent'));
  const count = root?.match(/\/Count\s+(\d+)/);
  return count ? Number(count[1]) : 0;
}

/** Carpeta raíz del paquete que contiene `entry` (sube hasta encontrar su package.json). */
function packageRoot(entry) {
  let dir = dirname(entry);
  while (!existsSync(join(dir, 'package.json'))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`No se encontró package.json para ${entry}`);
    dir = parent;
  }
  return dir;
}

async function renderMermaid(code, index, workDir, puppeteerFile) {
  const input = join(workDir, `diagram-${index}.mmd`);
  const output = join(workDir, `diagram-${index}.svg`);
  await writeFile(input, code, 'utf8');
  const mmdcRoot = packageRoot(require.resolve('@mermaid-js/mermaid-cli'));
  const mmdcBin = join(
    mmdcRoot,
    JSON.parse(readFileSync(join(mmdcRoot, 'package.json'), 'utf8')).bin.mmdc,
  );
  await execFileAsync(process.execPath, [
    mmdcBin,
    '-i',
    input,
    '-o',
    output,
    '-b',
    'white',
    '-p',
    puppeteerFile,
  ]);
  return output;
}

const CSS = `
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 10.5pt; line-height: 1.45; color: #1f2328; }
h1 { font-size: 22pt; border-bottom: 2px solid #d0d7de; padding-bottom: 6px; }
h2 { font-size: 16pt; border-bottom: 1px solid #d0d7de; padding-bottom: 4px; margin-top: 22px; page-break-after: avoid; }
h3 { font-size: 12.5pt; margin-top: 16px; page-break-after: avoid; }
code { font-family: Consolas, "Courier New", monospace; font-size: 9pt; background: #f6f8fa; padding: 1px 3px; border-radius: 3px; }
pre { background: #f6f8fa; padding: 8px 10px; border-radius: 4px; white-space: pre-wrap; word-break: break-word; }
pre code { background: none; padding: 0; font-size: 8.8pt; }
table { border-collapse: collapse; width: 100%; font-size: 9pt; page-break-inside: auto; }
th, td { border: 1px solid #d0d7de; padding: 4px 6px; vertical-align: top; }
th { background: #f6f8fa; }
tr { page-break-inside: avoid; }
img { max-width: 100%; display: block; margin: 10px auto; page-break-inside: avoid; }
a { color: #0550ae; text-decoration: none; }
`;

async function main() {
  const source = await readFile(SOURCE, 'utf8');
  const workDir = await mkdtemp(join(tmpdir(), 'knx-docs-'));
  try {
    const puppeteerFile = join(workDir, 'puppeteer.json');
    await writeFile(
      puppeteerFile,
      JSON.stringify({ args: ['--no-sandbox', '--disable-setuid-sandbox'] }),
      'utf8',
    );

    // Primero los enlaces del repo (las rutas file: de los diagramas no deben reescribirse), después los diagramas.
    let markdown = rewriteRepoLinks(source);
    const blocks = extractMermaidBlocks(markdown);
    for (let i = 0; i < blocks.length; i += 1) {
      const svg = await renderMermaid(blocks[i].code, i + 1, workDir, puppeteerFile);
      // data URI: el documento de md-to-pdf es about:blank y Chromium no carga file:// desde ahí.
      const svgDataUri = `data:image/svg+xml;base64,${(await readFile(svg)).toString('base64')}`;
      markdown = markdown.replace(blocks[i].full, `![Diagrama ${i + 1}](${svgDataUri})`);
    }
    markdown = anchorHeadings(markdown);

    const cssPath = join(workDir, 'guia.css');
    await writeFile(cssPath, CSS, 'utf8');
    const result = await mdToPdf(
      { content: markdown },
      {
        dest: OUTPUT,
        stylesheet: [cssPath],
        basedir: ROOT,
        pdf_options: {
          format: 'A4',
          margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' },
          printBackground: true,
          displayHeaderFooter: true,
          headerTemplate: '<span></span>',
          footerTemplate:
            '<div style="font-size:8px;width:100%;text-align:center;color:#57606a"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
        },
        launch_options: { args: ['--no-sandbox', '--disable-setuid-sandbox'] },
      },
    );
    if (!result?.content) throw new Error('md-to-pdf no devolvió contenido');
    const pages = countPdfPages(result.content);
    process.stdout.write(
      `PDF generado: ${OUTPUT} (${blocks.length} diagramas, ${pages} páginas)\n`,
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
