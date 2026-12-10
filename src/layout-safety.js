import { geometry, position, papers, layouts } from './print-layout.js';

// The original layout and PDF renderer both use PDF points, not CSS pixels.
export const CUT_STROKE_PT = 0.45;
const EPS = 1e-6; // Numerical tolerance in points only (not a physical clearance).
const mm = pt => pt * 25.4 / 72;
const fmt = pt => mm(pt).toFixed(2);
const finite = (...values) => values.every(Number.isFinite);
const positive = (...values) => finite(...values) && values.every(v => v > 0);
const box = ({ x, top, width, height }) => ({ left: x, top, right: x + width, bottom: top + height });
const intersection = (a, b) => ({
  width: Math.min(a.right, b.right) - Math.max(a.left, b.left),
  height: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
});
const intersects = ({ width, height }) => width > EPS && height > EPS;

function slotName(slot, index) {
  const name = slot?.doc?.name;
  const original = Number.isInteger(slot?.index) && slot.index >= 0 ? ' · 原稿第 ' + (slot.index + 1) + ' 页' : '';
  return '票位 ' + (index + 1) + (name ? '（' + name + original + '）' : '');
}

// Actual ink footprint for the axis-aligned, butt-cap cut lines drawn by mergePDF.
// Treat the dashed line as continuous: its gaps are not a safe cutting allowance.
function cutBox([x1, y1, x2, y2]) {
  const half = CUT_STROKE_PT / 2;
  if (y1 === y2) return { left: Math.min(x1, x2), right: Math.max(x1, x2), top: y1 - half, bottom: y1 + half };
  return { left: x1 - half, right: x1 + half, top: Math.min(y1, y2), bottom: Math.max(y1, y2) };
}

/** Inspect one materialized sheet without changing placement, slots, or settings. */
export function inspectSheet(sheet, pageNumber = 1) {
  const issues = [];
  function add(code, message, details = {}) {
    issues.push({ code, pageNumber, message: '第 ' + pageNumber + ' 排版页：' + message, ...details });
  }
  const options = sheet?.options;
  // Validate before calling geometry: a corrupt capacity could otherwise create an invalid grid.
  if (!options || !Array.isArray(sheet.items) || !Object.hasOwn(papers, options.paper) ||
      !['portrait', 'landscape'].includes(options.orientation) ||
      !layouts.some(l => l.count === options.perSheet && l[options.orientation]) ||
      !finite(options.margin, options.gap, options.scale) || options.margin < 0 || options.gap < 0 ||
      options.scale <= 0 || options.scale > 100 || typeof options.cut !== 'boolean' ||
      sheet.items.length > options.perSheet) {
    add('INVALID_GEOMETRY', '纸型、排版参数或票位数据无效。');
    return issues;
  }
  const grid = geometry(options);
  if (!positive(grid.width, grid.height, grid.cellW, grid.cellH, grid.scale) ||
      !finite(grid.margin) || grid.margin < 0 || grid.width <= 2 * grid.margin || grid.height <= 2 * grid.margin ||
      !grid.cuts.every(c => c.length === 4 && finite(...c) && (c[0] === c[2] || c[1] === c[3]))) {
    add('INVALID_GEOMETRY', '页边距或票间距导致可用排版区域无效。');
    return issues;
  }
  const region = { left: grid.margin, top: grid.margin, right: grid.width - grid.margin, bottom: grid.height - grid.margin };
  const valid = [];
  for (const [index, slot] of sheet.items.entries()) {
    if (slot == null) continue;
    const name = slotName(slot, index);
    if (!positive(slot.width, slot.height) || ![0, 90, 180, 270].includes(slot.turn) ||
        (slot.placement != null && !finite(slot.placement.x, slot.placement.y))) {
      add('INVALID_GEOMETRY', name + '尺寸、旋转或自由定位数据无效。', { slotIndexes: [index] });
      continue;
    }
    const pos = position(slot, index, grid);
    const rect = box(pos);
    if (!positive(pos.width, pos.height) || !finite(rect.left, rect.top, rect.right, rect.bottom)) {
      add('INVALID_GEOMETRY', name + '无法计算有效票面。', { slotIndexes: [index] });
      continue;
    }
    valid.push({ index, rect, name });
    const overflow = Math.max(region.left - rect.left, region.top - rect.top, rect.right - region.right, rect.bottom - region.bottom);
    if (overflow > EPS) {
      add('OUT_OF_BOUNDS', name + '超出设定打印区域（最大越界 ' + fmt(overflow) + ' mm）。',
        { slotIndexes: [index], overflowMM: mm(overflow) });
    }
    // A normalized coordinate outside [0,1] is invalid even if travel on that axis is zero.
    if (slot.placement != null && [slot.placement.x, slot.placement.y].some(n => n < 0 || n > 1) && overflow <= EPS) {
      add('INVALID_GEOMETRY', name + '自由定位坐标超出有效范围。', { slotIndexes: [index] });
    }
    for (const [cutIndex, cut] of grid.cuts.entries()) {
      if (!intersects(intersection(rect, cutBox(cut)))) continue;
      const horizontal = cut[1] === cut[3];
      const coordinate = horizontal ? cut[1] : cut[0];
      add('CUT_INTERSECTION', name + '与' + (horizontal ? '横向' : '纵向') + '裁切线相交（' +
        (horizontal ? 'Y' : 'X') + ' = ' + fmt(coordinate) + ' mm）。',
        { slotIndexes: [index], cutIndex, axis: horizontal ? 'y' : 'x', cutAtMM: mm(coordinate) });
    }
  }
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i], b = valid[j], overlap = intersection(a.rect, b.rect);
      if (intersects(overlap)) {
        add('OVERLAP', a.name + '与' + b.name + '重叠（' + fmt(overlap.width) + ' × ' + fmt(overlap.height) + ' mm）。',
          { slotIndexes: [a.index, b.index], overlapWidthMM: mm(overlap.width), overlapHeightMM: mm(overlap.height) });
      }
    }
  }
  return issues;
}

/** Preserve original imposed page numbers for custom-range and single-page output. */
export function inspectSheets(sheets, pageNumbers) {
  return sheets.flatMap((sheet, i) => inspectSheet(sheet, pageNumbers?.[i] ?? i + 1));
}

export class LayoutSafetyError extends Error {
  constructor(issues) {
    const shown = issues.slice(0, 5).map(issue => issue.message).join('\n');
    super('排版检查未通过，已阻止输出。\n' + shown + (issues.length > 5 ? '\n另有 ' + (issues.length - 5) + ' 项问题，请查看预览。' : ''));
    this.name = 'LayoutSafetyError';
    this.issues = issues;
  }
}

/** Hard gate for export AND print. Do not call from the diagnostic proof path. */
export function assertOutputSafe(sheets, pageNumbers) {
  const issues = inspectSheets(sheets, pageNumbers);
  if (issues.length) throw new LayoutSafetyError(issues);
}
