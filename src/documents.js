import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import { geometry, position } from './print-layout';
import { assertOutputSafe, CUT_STROKE_PT } from './layout-safety.js';
import workerURL from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerURL;
const resourceRoot = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdf-resources/';
export const fields = { number: '发票号码', date: '开票日期', amount: '价税合计', seller: '销售方' };

function openPDF(bytes) {
  return getDocument({
    data: bytes, isEvalSupported: false, useSystemFonts: true,
    cMapUrl: resourceRoot + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: resourceRoot + 'standard_fonts/', wasmUrl: resourceRoot + 'wasm/',
    iccUrl: resourceRoot + 'iccs/',
  }).promise;
}

async function paint(page, maxWidth, maxHeight = maxWidth) {
  const original = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(maxWidth / original.width, maxHeight / original.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
  return canvas;
}

export function extractMetadata(text) {
  const compact = text.replace(/\s/g, '');
  const date = compact.match(/开票日期[：:]?(\d{4})[年./-](\d{1,2})[月./-](\d{1,2})/);
  const total = compact.match(/(?:小写[)）]?|价税合计[（(]小写[）)]|含税总额)[：:]?[¥￥]?(-?[\d,]+\.\d{2})(?!\d)/);
  const seller = text.match(/销\s*售\s*方(?:名称)?\s*[：:]\s*([^\n]{2,70}?)(?=\s{2,}|\n|$)/);
  return {
    number: compact.match(/发票号码[：:]?(\d{20}|\d{8})(?!\d)/)?.[1] || '',
    date: date ? [date[1], date[2].padStart(2, '0'), date[3].padStart(2, '0')].join('-') : '',
    amount: total?.[1].replaceAll(',', '') || '', seller: seller?.[1].trim() || '',
  };
}

export async function importDocument(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
  const result = { id: crypto.randomUUID(), file, name: file.name, hash, pages: [], meta: extractMetadata('') };
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    result.format = 'PDF';
    const pdf = await openPDF(bytes);
    try {
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const { width, height } = page.getViewport({ scale: 1 });
        const canvas = await paint(page, 480, 480);
        result.pages.push({ width, height, thumb: canvas.toDataURL('image/webp', .76) });
        canvas.width = 0;
        if (pdf.numPages === 1) {
          const content = await page.getTextContent();
          result.meta = extractMetadata(content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join(''));
        }
        page.cleanup();
      }
    } finally { await pdf.destroy(); }
  } else {
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) && !['image/jpeg','image/png','image/webp'].includes(file.type)) {
      throw new Error('请选择 PDF、JPG、PNG 或 WebP 文件');
    }
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      result.pages.push({ width: bitmap.width, height: bitmap.height, thumb: canvas.toDataURL('image/webp', .76) });
      result.format = (file.type.split('/')[1] || file.name.split('.').pop()).toUpperCase().replace('JPEG', 'JPG');
    } finally { bitmap.close(); }
  }
  return result;
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function preparePrint(blob) {
  const frame = document.createElement('iframe');
  frame.title = '发票打印稿'; frame.className = 'print-frame'; document.body.append(frame);
  let pdf;
  try {
    pdf = await openPDF(new Uint8Array(await blob.arrayBuffer()));
    const doc = frame.contentDocument;
    const style = doc.createElement('style');
    const rules = [];
    style.textContent = '@page{margin:0}*{margin:0;padding:0}section{break-after:page;overflow:hidden}section:last-child{break-after:auto}img{display:block;width:100%;height:100%}';
    doc.head.append(style); doc.title = '票序 · 发票合并打印';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const { width, height } = page.getViewport({ scale: 1 });
      const name = 'sheet' + i;
      rules.push('@page ' + name + '{size:' + width + 'pt ' + height + 'pt;margin:0}');
      const section = doc.createElement('section');
      section.style.cssText = 'page:' + name + ';width:' + width + 'pt;height:' + height + 'pt';
      const canvas = await paint(page, 3250, 3250);
      const img = doc.createElement('img');
      img.src = canvas.toDataURL('image/png');
      section.append(img); doc.body.append(section);
      await img.decode(); canvas.width = 0; page.cleanup();
    }
    style.append(rules.join('\n'));
    frame.contentWindow.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 1000), { once: true });
    frame.contentWindow.focus(); frame.contentWindow.print();
  } catch (err) { frame.remove(); throw err; }
  finally { await pdf?.destroy(); }
}

async function openPrintSource(doc, PDFDocument) {
  if (doc.format !== 'PDF') {
    const bitmap = await createImageBitmap(doc.file);
    return { doc, bitmap, close: () => bitmap.close() };
  }
  const bytes = new Uint8Array(await doc.file.arrayBuffer());
  let native;
  try { native = await PDFDocument.load(bytes); } catch { /* PDF.js can render some PDFs that cannot be embedded. */ }
  const renderer = await openPDF(bytes);
  return { doc, native, renderer, close: () => renderer.destroy() };
}

function drawBox(pos, pageHeight, angle, degrees) {
  const sideways = angle === 90 || angle === 270;
  return {
    x: pos.x + ([180, 270].includes(angle) ? pos.width : 0),
    y: pageHeight - pos.top - pos.height + ([90, 180].includes(angle) ? pos.height : 0),
    width: sideways ? pos.height : pos.width,
    height: sideways ? pos.width : pos.height,
    rotate: degrees(-angle),
  };
}

async function drawSlot(out, sheet, source, slot, pos, degrees) {
  const page = source.renderer && await source.renderer.getPage(slot.index + 1);
  try {
    const native = source.native?.getPage(slot.index);
    if (native?.node.Contents() && !(await page.getAnnotations()).length) {
      try {
        // PDF.js exposes the visible intersection of CropBox and MediaBox.
        const [left, bottom, right, top] = page.view;
        const angle = (page.rotate + slot.turn + 360) % 360;
        const part = await out.embedPage(native, { left, bottom, right, top }, [1, 0, 0, 1, -left, -bottom]);
        await part.embed();
        sheet.drawPage(part, drawBox(pos, sheet.getHeight(), angle, degrees));
        return;
      } catch { /* Use the rendered appearance for unsupported vector content. */ }
    }
    // PDF.js has already applied the source PDF rotation; only the user's turn remains.
    const box = drawBox(pos, sheet.getHeight(), slot.turn, degrees);
    let canvas;
    if (page) canvas = await paint(page, box.width * 4, box.height * 4);
    else {
      const bitmap = source.bitmap;
      const ratio = Math.min(1, box.width * 4 / bitmap.width, box.height * 4 / bitmap.height);
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    }
    try {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const image = await out.embedPng(await blob.arrayBuffer());
      sheet.drawImage(image, box);
    } finally { canvas.width = 0; }
  } finally { page?.cleanup(); }
}

// All public PDF export/print callers go through this guard before loading sources.
export async function mergePDF(sheets, { pageNumbers, ...options } = {}) {
  assertOutputSafe(sheets, pageNumbers);
  return buildPDF(sheets, options);
}

// Diagnostic previews may deliberately show unsafe layouts, never download or print them.
async function buildPDF(sheets, { onProgress, signal } = {}) {
  const { PDFDocument, rgb, degrees } = await import('pdf-lib');
  const out = await PDFDocument.create();
  out.setTitle('票序 · 发票合并打印');
  out.setCreator('票序 Paperdesk');
  const total = sheets.reduce((sum, sheet) => sum + sheet.items.filter(Boolean).length, 0);
  let count = 0, source;
  try {
    for (const { items, options } of sheets) {
      const grid = geometry(options);
      signal?.throwIfAborted();
      const sheet = out.addPage([grid.width, grid.height]);
      for (const [x1, y1, x2, y2] of grid.cuts) {
        sheet.drawLine({ start: { x: x1, y: grid.height - y1 }, end: { x: x2, y: grid.height - y2 },
          thickness: CUT_STROKE_PT, color: rgb(.68, .68, .7), dashArray: [3, 3] });
      }
      for (const [index, slot] of items.entries()) {
        if (!slot) continue;
        signal?.throwIfAborted();
        if (source?.doc !== slot.doc) {
          await source?.close();
          source = null;
          source = await openPrintSource(slot.doc, PDFDocument);
        }
        await drawSlot(out, sheet, source, slot, position(slot, index, grid), degrees);
        onProgress?.(++count, total);
      }
    }
    signal?.throwIfAborted();
    return new Blob([await out.save()], { type: 'application/pdf' });
  } finally { await source?.close(); }
}

export async function renderProof(sheet, signal) {
  const blob = await buildPDF([sheet], { signal });
  signal.throwIfAborted();
  const doc = await openPDF(new Uint8Array(await blob.arrayBuffer()));
  try {
    signal.throwIfAborted();
    const page = await doc.getPage(1);
    const canvas = await paint(page, 2400);
    try {
      signal.throwIfAborted();
      return await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    } finally { canvas.width = 0; }
  } finally { await doc.destroy(); }
}
