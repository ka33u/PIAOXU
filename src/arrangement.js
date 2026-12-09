import { defaults } from './print-layout.js';

export function sourcePages(files) {
  return files.flatMap(doc => doc.pages.map((page, index) => ({
    ...page, doc, index, key: doc.id + ':' + index, turn: doc.turn || 0,
  })));
}

export function updateLayout(options, patch) {
  const next = { ...options, ...patch };
  if (patch.perSheet === 8) next.orientation = 'portrait';
  else if (patch.perSheet === 9) next.orientation = 'landscape';
  else if (next.perSheet >= 8) next.perSheet = next.orientation === 'portrait' ? 8 : 9;
  return next;
}

function createSheet(options, entries, id = crypto.randomUUID()) {
  const cells = Array(options.perSheet).fill(null);
  entries.forEach((entry, i) => { cells[i] = entry; });
  return { id, options, cells };
}

function pack(entries, options) {
  const result = [];
  for (let i = 0; i < entries.length; i += options.perSheet)
    result.push(createSheet(options, entries.slice(i, i + options.perSheet)));
  return result;
}

// Keep explicit gaps in earlier sheets. New originals continue from the last sheet.
function reconcile(plan, pages, options) {
  const remaining = new Set(pages.map(page => page.key));
  const kept = plan.map(sheet => ({ ...sheet, cells: sheet.cells.map(entry =>
    entry && remaining.delete(entry.key) ? entry : null) })).filter(sheet => sheet.cells.some(Boolean));
  const additions = Array.from(remaining, key => ({ key }));
  let consumed = 0;
  const last = kept.at(-1);
  if (last) last.cells = last.cells.map(entry => !entry && consumed < additions.length ? additions[consumed++] : entry);
  return kept.concat(pack(additions.slice(consumed), options));
}

function resize(sheet, options) {
  if (sheet.cells.length === options.perSheet) return [{ ...sheet, options }];
  // Keep positions that still have a matching cell. Fill holes before creating overflow sheets.
  const cells = Array.from({ length: options.perSheet }, (_, i) => sheet.cells[i] || null);
  const overflow = sheet.cells.slice(options.perSheet).filter(Boolean);
  let used = 0;
  for (let i = 0; i < cells.length && used < overflow.length; i++) {
    if (!cells[i]) cells[i] = { key: overflow[used++].key };
  }
  return [{ ...sheet, options, cells }, ...pack(overflow.slice(used).map(({ key }) => ({ key })), options)];
}

export function arrange(state, action) {
  const { plan, options } = state;
  switch (action.type) {
    case 'files': {
      const files = action.update(state.files);
      const pages = sourcePages(files);
      const entries = pages.map(({ key }) => ({ key }));
      let next;
      if (!state.manual) next = pack(entries, options);
      else if (action.reorder) {
        let i = 0;
        next = plan.map(sheet => ({ ...sheet, cells: sheet.cells.map(entry => entry ? { ...entry, key: entries[i++].key } : null) }));
      } else next = reconcile(plan, pages, options);
      return { ...state, files, plan: next, manual: files.length > 0 && state.manual, undo: null };
    }
    case 'settings': {
      const patch = action.patch;
      const nextOptions = updateLayout(options, patch);
      const unchanged = before => Object.keys(patch).every(key => before[key] === patch[key]);
      if (action.sheetId ? plan.some(s => s.id === action.sheetId && unchanged(s.options)) :
        unchanged(options) && plan.every(s => unchanged(s.options))) return state;
      let next;
      if (action.sheetId) {
        next = plan.flatMap(sheet => sheet.id === action.sheetId ? resize(sheet, updateLayout(sheet.options, patch)) : [sheet]);
      } else if (patch.perSheet !== undefined) {
        const entries = plan.flatMap(sheet => sheet.cells.filter(Boolean).map(({ key }) => ({ key })));
        next = pack(entries, nextOptions);
      } else {
        next = plan.flatMap(sheet => resize(sheet, updateLayout(sheet.options, patch)));
      }
      return { ...state, plan: next, options: action.sheetId ? options : nextOptions,
        manual: !!action.sheetId || state.manual, undo: { plan, options, manual: state.manual } };
    }
    case 'move': {
      const { from, to, placement } = action;
      const src = plan.find(sheet => sheet.id === from.id);
      const entry = src?.cells[from.index];
      if (!entry || (from.id === to.id && from.index === to.index && !placement && !entry.placement)) return state;
      const isNew = to.id === 'new';
      const dst = isNew ? createSheet(options, [], action.newId) : plan.find(sheet => sheet.id === to.id);
      if (!dst || to.index < 0 || to.index >= dst.cells.length) return state;
      const next = (isNew ? [...plan, dst] : plan).map(sheet => {
        if (sheet !== src && sheet !== dst) return sheet;
        const cells = [...sheet.cells];
        if (sheet === src) cells[from.index] = dst.cells[to.index] ? { key: dst.cells[to.index].key } : null;
        if (sheet === dst) cells[to.index] = placement ? { key: entry.key, placement } : { key: entry.key };
        return { ...sheet, cells };
      }).filter(sheet => sheet.cells.some(Boolean));
      return { ...state, plan: next, manual: true, undo: { plan, options, manual: state.manual } };
    }
    case 'undo':
      return state.undo ? { ...state, ...state.undo, undo: null } : state;
    default: return state;
  }
}

export function initialArrangement(options = defaults) {
  return { options, files: [], plan: [], manual: false, undo: null };
}

export function materialize(plan, files) {
  const originals = new Map(sourcePages(files).map(page => [page.key, page]));
  return plan.map(({ id, options, cells }) => ({ id, options, items: cells.map(entry =>
    entry ? { ...originals.get(entry.key), placement: entry.placement } : null) }));
}
