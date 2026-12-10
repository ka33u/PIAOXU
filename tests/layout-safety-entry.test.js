import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { defaults } from '../src/print-layout.js';
import { LayoutSafetyError } from '../src/layout-safety.js';

// Exercise the actual patched documents.js module. Only its browser-only imports and PDF
// library are substituted; mergePDF, buildPDF, renderProof and all guard code stay intact.
// This verifies control flow, NOT actual PDF encoding or browser/physical printing.
const dataURL = js => 'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
const sentinel = 'TEST_PDF_BUILDER_REACHED';
const pdfMock = dataURL(`export const PDFDocument = { create: async () => { throw new Error('${sentinel}'); } }; export const rgb = () => {}; export const degrees = () => {};`);
let source = await readFile(new URL('../src/documents.js', import.meta.url), 'utf8');
function replaceExact(before, after) {
  assert.equal(source.split(before).length, 2, 'Expected unique mock anchor: ' + before);
  source = source.replace(before, after);
}
replaceExact("import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';", "const getDocument = () => { throw new Error('unexpected PDF.js call'); }; const GlobalWorkerOptions = {};");
replaceExact("import workerURL from 'pdfjs-dist/build/pdf.worker.min.mjs?url';", "const workerURL = 'mock-worker';");
replaceExact("from './print-layout'", `from '${new URL('../src/print-layout.js', import.meta.url).href}'`);
replaceExact("from './layout-safety.js'", `from '${new URL('../src/layout-safety.js', import.meta.url).href}'`);
replaceExact('import.meta.env.DEV', 'false');
replaceExact("import('pdf-lib')", `import('${pdfMock}')`);
const { mergePDF, renderProof } = await import(dataURL(source));
const item = { width: 240, height: 100, turn: 0 };
const safe = { options: defaults, items: [item, null] };
const unsafe = { options: defaults, items: [{ ...item, placement: { x: .5, y: .5 } }, null] };

test('actual mergePDF entry rejects unsafe input before PDFDocument.create', async () => {
  await assert.rejects(mergePDF([safe, unsafe], { pageNumbers: [2, 7] }), err =>
    err instanceof LayoutSafetyError && err.issues[0].pageNumber === 7 && err.issues[0].code === 'CUT_INTERSECTION');
});

test('actual mergePDF entry allows safe input to reach PDF builder (mock sentinel)', async () => {
  await assert.rejects(mergePDF([safe]), { message: sentinel });
});

test('actual renderProof permits diagnostic unsafe layout to reach builder (mock sentinel)', async () => {
  await assert.rejects(renderProof(unsafe, new AbortController().signal), { message: sentinel });
});
