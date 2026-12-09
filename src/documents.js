import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerURL from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerURL;
const resourceRoot = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdf-resources/';
const mm = 72 / 25.4;
export const defaults = { perSheet: 2, orientation: 'portrait', margin: 8, cut: true };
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

export function geometry(options) {
  const landscape = options.orientation === 'landscape';
  const width = (landscape ? 297 : 210) * mm, height = (landscape ? 210 : 297) * mm;
  const columns = options.perSheet === 4 || (landscape && options.perSheet === 2) ? 2 : 1;
  const rows = options.perSheet / columns;
  const margin = options.margin * mm, gap = 4 * mm;
  const cellW = (width - 2 * margin - (columns - 1) * gap) / columns;
  const cellH = (height - 2 * margin - (rows - 1) * gap) / rows;
  return { width, height, columns, rows, margin, gap, cellW, cellH };
}

export function pageSlots(docs) {
  return docs.flatMap(doc => doc.pages.map((page, index) => ({ ...page, doc, index })));
}

export function position(slot, index, layout) {
  const { columns, cellW, cellH, gap, margin } = layout;
  const factor = Math.min(cellW / slot.width, cellH / slot.height);
  const width = slot.width * factor, height = slot.height * factor;
  const x = margin + (index % columns) * (cellW + gap) + (cellW - width) / 2;
  const top = margin + Math.floor(index / columns) * (cellH + gap) + (cellH - height) / 2;
  return { width, height, x, top };
}

export async function mergePDF(docs, options, progress) {
  const { PDFDocument, rgb, degrees } = await import('pdf-lib');
  const out = await PDFDocument.create();
  out.setTitle('票序 · 发票合并打印');
  out.setCreator('票序 Paperdesk');
  const grid = geometry(options);
  const total = docs.reduce((sum, doc) => sum + doc.pages.length, 0);
  let count = 0, sheet;
  for (const doc of docs) {
    let source, renderer, bitmap;
    const bytes = new Uint8Array(await doc.file.arrayBuffer());
    try {
      if (doc.format === 'PDF') {
        try { source = await PDFDocument.load(bytes); } catch { /* PDF.js can render some PDFs that pdf-lib cannot embed. */ }
        renderer = await openPDF(bytes.slice());
      } else { bitmap = await createImageBitmap(doc.file); }
      for (let index = 0; index < doc.pages.length; index++) {
        const cell = count % options.perSheet;
        if (!cell) {
          sheet = out.addPage([grid.width, grid.height]);
          if (options.cut) {
            const base = { thickness: .45, color: rgb(.68,.68,.7), dashArray: [3,3] };
            if (grid.rows === 2) sheet.drawLine({ ...base, start: { x: grid.margin, y: grid.height / 2 }, end: { x: grid.width-grid.margin, y: grid.height / 2 } });
            if (grid.columns === 2) sheet.drawLine({ ...base, start: { x: grid.width / 2, y: grid.margin }, end: { x: grid.width / 2, y: grid.height-grid.margin } });
          }
        }
        const pos = position(doc.pages[index], cell, grid);
        const y = grid.height - pos.top - pos.height;
        const native = source?.getPage(index);
        const rendered = renderer ? await renderer.getPage(index + 1) : null;
        const annotations = rendered ? await rendered.getAnnotations() : [];
        let drawn = false;
        if (native && annotations.length === 0 && native.node.Contents()) {
          try {
            const { x, y: cropY, width, height } = native.getCropBox();
            const rotation = ((native.getRotation().angle % 360) + 360) % 360;
            const swapped = rotation === 90 || rotation === 270;
            const item = await out.embedPage(native, {left:x, bottom:cropY, right:x+width, top:cropY+height}, [1,0,0,1,-x,-cropY]);
            await item.embed();
            sheet.drawPage(item, {
              x: pos.x + ([180,270].includes(rotation) ? pos.width : 0),
              y: y + ([90,180].includes(rotation) ? pos.height : 0),
              width: swapped ? pos.height : pos.width, height: swapped ? pos.width : pos.height, rotate: degrees(-rotation),
            });
            drawn = true;
          } catch { /* Use the rendered page when a PDF feature cannot be embedded. */ }
        }
        if (!drawn) {
          let canvas;
          if (rendered) canvas = await paint(rendered, pos.width * 4, pos.height * 4);
          else {
            const ratio = Math.min(1, pos.width * 4 / bitmap.width, pos.height * 4 / bitmap.height);
            canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bitmap.width * ratio)); canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
            const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          }
          const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
          canvas.width = 0;
          const embedded = await out.embedPng(await blob.arrayBuffer());
          sheet.drawImage(embedded, { x: pos.x, y, width: pos.width, height: pos.height });
        }
        rendered?.cleanup();
        progress?.(++count, total);
      }
    } finally { bitmap?.close(); if (renderer) await renderer.destroy(); }
  }
  return new Blob([await out.save()], { type: 'application/pdf' });
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function preparePrint(blob, options) {
  const frame = document.createElement('iframe');
  frame.title = '发票打印稿'; frame.className = 'print-frame'; document.body.append(frame);
  const pdf = await openPDF(new Uint8Array(await blob.arrayBuffer()));
  try {
    const doc = frame.contentDocument;
    const style = doc.createElement('style');
    style.textContent = '@page{size:A4 ' + options.orientation + ';margin:0}*{margin:0;padding:0}img{display:block;width:100%;height:auto;break-after:page}img:last-child{break-after:auto}';
    doc.head.append(style); doc.title = '票序 · 发票合并打印';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i), canvas = await paint(page, 3250, 3250);
      const img = doc.createElement('img'); img.src = canvas.toDataURL('image/png'); doc.body.append(img);
      await img.decode(); canvas.width = 0; page.cleanup();
    }
    frame.contentWindow.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 1000), { once: true });
    frame.contentWindow.focus(); frame.contentWindow.print();
  } catch (err) { frame.remove(); throw err; }
  finally { await pdf.destroy(); }
}
