const pointsPerMillimetre = 72 / 25.4;
export const papers = {
  A4: [210, 297],
  A5: [148, 210],
  A3: [297, 420],
  Letter: [215.9, 279.4],
};
// Column counts for each sheet orientation; row count follows from the number of slots.
export const layouts = [
  { count: 1, portrait: 1, landscape: 1 },
  { count: 2, portrait: 1, landscape: 2 },
  { count: 4, portrait: 2, landscape: 2 },
  { count: 6, portrait: 2, landscape: 3 },
  { count: 8, portrait: 2 },
  { count: 9, landscape: 3 },
];
export const defaults = Object.freeze({
  paper: 'A4', orientation: 'portrait', perSheet: 2,
  margin: 8, gap: 4, scale: 100, cut: true,
});

const preferenceKey = 'paperdesk.print-layout.v1';

export function loadPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (!saved || !Object.hasOwn(papers, saved.paper) ||
        !['portrait', 'landscape'].includes(saved.orientation) ||
        !layouts.some(layout => layout.count === saved.perSheet && layout[saved.orientation]) || typeof saved.cut !== 'boolean') return defaults;
    for (const [key, min, max] of [['margin', 0, 30], ['gap', 0, 20], ['scale', 50, 100]]) {
      if (!Number.isInteger(saved[key]) || saved[key] < min || saved[key] > max) return defaults;
    }
    return Object.fromEntries(Object.keys(defaults).map(key => [key, saved[key]]));
  } catch { return defaults; }
}

export function savePreferences(options) {
  localStorage.setItem(preferenceKey, JSON.stringify(options));
}

export function geometry(options) {
  const landscape = options.orientation === 'landscape';
  const [short, long] = papers[options.paper];
  const widthMM = landscape ? long : short, heightMM = landscape ? short : long;
  const width = widthMM * pointsPerMillimetre, height = heightMM * pointsPerMillimetre;
  const layout = layouts.find(item => item.count === options.perSheet);
  const columns = layout[options.orientation];
  const rows = options.perSheet / columns;
  const margin = options.margin * pointsPerMillimetre, gap = options.gap * pointsPerMillimetre;
  const cellW = (width - 2 * margin - (columns - 1) * gap) / columns;
  const cellH = (height - 2 * margin - (rows - 1) * gap) / rows;
  const cuts = [];
  if (options.cut) {
    for (let row = 1; row < rows; row++) {
      const y = margin + row * (cellH + gap) - gap / 2;
      cuts.push([margin, y, width - margin, y]);
    }
    for (let column = 1; column < columns; column++) {
      const x = margin + column * (cellW + gap) - gap / 2;
      cuts.push([x, margin, x, height - margin]);
    }
  }
  return { width, height, widthMM, heightMM, columns, margin, gap, cellW, cellH, scale: options.scale / 100, cuts };
}

export function position(slot, index, grid) {
  const sideways = slot.turn === 90 || slot.turn === 270;
  const w = sideways ? slot.height : slot.width, h = sideways ? slot.width : slot.height;
  const factor = Math.min(grid.cellW / w, grid.cellH / h) * grid.scale;
  const width = w * factor, height = h * factor;
  const x = grid.margin + (index % grid.columns) * (grid.cellW + grid.gap) + (grid.cellW - width) / 2;
  const top = grid.margin + Math.floor(index / grid.columns) * (grid.cellH + grid.gap) + (grid.cellH - height) / 2;
  if (slot.placement) {
    return {
      x: grid.margin + slot.placement.x * Math.max(0, grid.width - 2 * grid.margin - width),
      top: grid.margin + slot.placement.y * Math.max(0, grid.height - 2 * grid.margin - height),
      width, height,
    };
  }
  return { x, top, width, height };
}

// Page numbers refer to the imposed sheets, including a partially filled last sheet.
export function outputPages(mode, text, current, count) {
  if (!count) return { indexes: [], error: '' };
  if (mode === 'all') return { indexes: Array.from({ length: count }, (_, i) => i), error: '' };
  if (mode === 'current') return { indexes: [current], error: '' };
  const indexes = new Set();
  const parts = text.normalize('NFKC').trim().split(/[,，、;；]/);
  for (const part of parts) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–—至]\s*(\d+))?$/);
    if (!match) return { indexes: [], error: '请输入页码或连续页段，如 1, 3–5。' };
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    if (start < 1 || end > count || start > count || end < 1)
      return { indexes: [], error: '页码应在 1 至 ' + count + ' 之间。' };
    if (end < start) return { indexes: [], error: '页段的结束页应大于或等于起始页。' };
    for (let page = start; page <= end; page++) indexes.add(page - 1);
  }
  return { indexes: [...indexes].sort((a, b) => a - b), error: '' };
}
