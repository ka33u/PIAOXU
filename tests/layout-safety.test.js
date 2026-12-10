import assert from 'node:assert/strict';
import test from 'node:test';
import { defaults, geometry, layouts, outputPages, papers, position } from '../src/print-layout.js';
import { arrange, initialArrangement, materialize } from '../src/arrangement.js';
import { assertOutputSafe, inspectSheet, inspectSheets, LayoutSafetyError, CUT_STROKE_PT } from '../src/layout-safety.js';

const toMM = n => n * 25.4 / 72;
const near = (a, b, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const invoice = (extra = {}) => ({ width: 240, height: 100, turn: 0, ...extra });
const sheet = (items, patch = {}) => ({ id: 's', options: { ...defaults, ...patch }, items });
const codes = issues => issues.map(i => i.code);
const center = { x: .5, y: .5 };

// Set the requested top-left in PDF points through the original normalized placement model.
function at(item, index, grid, x, top) {
  const p = position(item, index, grid);
  const travelX = grid.width - 2 * grid.margin - p.width;
  const travelY = grid.height - 2 * grid.margin - p.height;
  return { ...item, placement: {
    x: travelX > 1e-8 ? (x - grid.margin) / travelX : 0,
    y: travelY > 1e-8 ? (top - grid.margin) / travelY : 0,
  }};
}

test('A4 portrait two-up: exact reported 2.4:1 centered incident', () => {
  const s = sheet([invoice({ placement: center }), null]);
  const g = geometry(s.options), p = position(s.items[0], 0, g);
  near(toMM(p.width), 194);
  near(toMM(p.top), 108.08333333333333);
  near(toMM(p.top + p.height), 188.91666666666666);
  near(toMM(g.cuts[0][1]), 148.5);
  const issues = inspectSheet(s);
  assert.deepEqual(codes(issues), ['CUT_INTERSECTION']);
  assert.equal(issues[0].axis, 'y');
  near(issues[0].cutAtMM, 148.5);
  assert.throws(() => assertOutputSafe([s]), LayoutSafetyError);
});

test('normal grid, sparse page, and empty editor page are safe', () => {
  for (const items of [[invoice(), invoice()], [null, invoice()], [null, null]]) {
    assert.deepEqual(inspectSheet(sheet(items)), []);
    assert.doesNotThrow(() => assertOutputSafe([sheet(items)]));
  }
});

test('two fully overlapping free placements are reported as one pair, with area dimensions', () => {
  const issues = inspectSheet(sheet([invoice({ placement: center }), invoice({ placement: center })], { cut: false }), 4);
  assert.deepEqual(codes(issues), ['OVERLAP']);
  assert.deepEqual(issues[0].slotIndexes, [0, 1]);
  assert.equal(issues[0].pageNumber, 4);
  near(issues[0].overlapWidthMM, 194);
  near(issues[0].overlapHeightMM, 194 / 2.4);
});

test('partial overlap and exact edge contact are distinguished', () => {
  const s = sheet([], { cut: false, scale: 50 });
  const g = geometry(s.options), a = invoice(), p = position(a, 0, g);
  const left = g.margin, top = g.margin;
  const first = at(a, 0, g, left, top);
  const touching = at(a, 1, g, left, top + p.height);
  assert.deepEqual(inspectSheet({ ...s, items: [first, touching] }), []);
  const overlaps = at(a, 1, g, left + p.width / 2, top + p.height / 2);
  const problems = inspectSheet({ ...s, items: [first, overlaps] });
  assert.deepEqual(codes(problems), ['OVERLAP']);
  near(problems[0].overlapWidthMM, toMM(p.width / 2));
  near(problems[0].overlapHeightMM, toMM(p.height / 2));
});

test('closing cut lines only clears cut conflicts, not overlap', () => {
  assert.deepEqual(inspectSheet(sheet([invoice({ placement: center }), null], { cut: false })), []);
  const both = [invoice({ placement: center }), invoice({ placement: center })];
  assert.deepEqual(codes(inspectSheet(sheet(both))), ['CUT_INTERSECTION', 'CUT_INTERSECTION', 'OVERLAP']);
  assert.deepEqual(codes(inspectSheet(sheet(both, { cut: false }))), ['OVERLAP']);
});

test('landscape two-up detects vertical cut; four-up detects both axes', () => {
  let issues = inspectSheet(sheet([invoice({ placement: center }), null], { orientation: 'landscape' }));
  assert.deepEqual(issues.map(i => i.axis), ['x']);
  near(issues[0].cutAtMM, 148.5);
  issues = inspectSheet(sheet([invoice({ placement: center }), null, null, null], { perSheet: 4 }));
  assert.deepEqual(issues.map(i => i.axis), ['y', 'x']);
  near(issues[1].cutAtMM, 105);
});

test('actual 0.45 pt stroke: touching the ink edge is safe, entering ink is not', () => {
  const s = sheet([], { scale: 50 });
  const g = geometry(s.options), a = invoice(), p = position(a, 0, g);
  const cut = g.cuts[0][1];
  const nearEdge = cut - CUT_STROKE_PT / 2 - p.height;
  const safe = at(a, 0, g, g.margin, nearEdge);
  const unsafe = at(a, 0, g, g.margin, nearEdge + .1);
  assert.deepEqual(inspectSheet({ ...s, items: [safe, null] }), []);
  assert.deepEqual(codes(inspectSheet({ ...s, items: [unsafe, null] })), ['CUT_INTERSECTION']);
});

test('zero gap: grid content reaching a cut line is conservatively blocked', () => {
  const wide = invoice({ width: 100, height: 200 });
  const s = sheet([wide, null], { gap: 0 });
  assert.deepEqual(codes(inspectSheet(s)), ['CUT_INTERSECTION']);
  assert.deepEqual(inspectSheet({ ...s, options: { ...s.options, cut: false } }), []);
});

test('configured margins: all legal corner positions are accepted, including equality', () => {
  for (const turn of [0, 90, 180, 270]) {
    for (const x of [0, 1]) for (const y of [0, 1]) {
      const s = sheet([invoice({ turn, placement: { x, y } }), null], { cut: false, scale: 75 });
      assert.deepEqual(inspectSheet(s), [], JSON.stringify({ turn, x, y }));
    }
  }
});

test('out of configured print area on all four sides is detected and blocks output', () => {
  for (const placement of [{ x: -.1, y: .1 }, { x: 1.1, y: .1 }, { x: .1, y: -.1 }, { x: .1, y: 1.1 }]) {
    const s = sheet([invoice({ placement }), null], { cut: false, scale: 50 });
    const issues = inspectSheet(s);
    assert.deepEqual(codes(issues), ['OUT_OF_BOUNDS']);
    assert.ok(issues[0].overflowMM > 0);
    assert.throws(() => assertOutputSafe([s]), LayoutSafetyError);
  }
});

test('a cut is a finite segment, not an infinite line', () => {
  const s = sheet([], { scale: 50 });
  const g = geometry(s.options), a = invoice(), p = position(a, 0, g);
  const outside = at(a, 0, g, g.margin - p.width - 1, g.cuts[0][1] - p.height / 2);
  assert.deepEqual(codes(inspectSheet({ ...s, items: [outside, null] })), ['OUT_OF_BOUNDS']);
});

test('bad placement, missing dimensions, wrong rotation and impossible geometry fail closed', () => {
  const bad = [invoice({ width: 0 }), invoice({ height: Infinity }), invoice({ turn: 45 }),
    invoice({ placement: { x: NaN, y: .5 } }), {}, invoice({ placement: { x: 2, y: .1 } })];
  for (const item of bad) {
    const s = sheet([item, null], { cut: false });
    assert.ok(codes(inspectSheet(s)).includes('INVALID_GEOMETRY'));
    assert.throws(() => assertOutputSafe([s]), LayoutSafetyError);
  }
  for (const patch of [{ paper: 'fake' }, { orientation: 'landscape', perSheet: 8 }, { margin: 200 }, { gap: NaN }, { scale: 0 }]) {
    assert.deepEqual(codes(inspectSheet(sheet([invoice(), null], patch))), ['INVALID_GEOMETRY']);
  }
  assert.deepEqual(codes(inspectSheet(undefined)), ['INVALID_GEOMETRY']);
});

test('normal grids remain safe across all paper sizes, allowed layouts, rotation and scaling', () => {
  let cases = 0;
  for (const paper of Object.keys(papers)) for (const orientation of ['portrait', 'landscape']) {
    for (const layout of layouts.filter(l => l[orientation])) for (const scale of [50, 75, 100]) {
      for (const turn of [0, 90, 180, 270]) for (const margin of [0, 8, 30]) {
        const s = sheet(Array.from({ length: layout.count }, () => invoice({ turn })),
          { paper, orientation, perSheet: layout.count, margin, gap: 4, scale });
        assert.deepEqual(inspectSheet(s), [], JSON.stringify(s.options));
        cases++;
      }
    }
  }
  assert.equal(cases, 1440);
});

test('only selected output pages are checked, with original imposed page numbers', () => {
  const safe = sheet([invoice(), null]);
  const unsafe = sheet([invoice({ placement: center }), null]);
  const sheets = [unsafe, safe, unsafe];
  const selection = outputPages('custom', '2', 0, sheets.length).indexes;
  assert.doesNotThrow(() => assertOutputSafe(selection.map(i => sheets[i]), selection.map(i => i + 1)));
  const issues = inspectSheets([sheets[2]], [3]);
  assert.equal(issues[0].pageNumber, 3);
  assert.throws(() => assertOutputSafe([sheets[2]], [3]), err =>
    err instanceof LayoutSafetyError && err.issues[0].pageNumber === 3 && /第 3 排版页/.test(err.message));
  assert.throws(() => assertOutputSafe(sheets), err => err.issues.length === 2);
});

test('real reducer: same-sheet free move is preserved and undo clears conflict', () => {
  const file = { id: 'f', name: '模拟发票.pdf', pages: [invoice(), invoice()] };
  let state = arrange(initialArrangement(), { type: 'files', update: () => [file] });
  const id = state.plan[0].id;
  const addr = { id, index: 0 };
  state = arrange(state, { type: 'move', from: addr, to: addr, placement: center });
  assert.deepEqual(state.plan[0].cells[0].placement, center);
  let sheets = materialize(state.plan, state.files);
  assert.ok(codes(inspectSheet(sheets[0])).includes('CUT_INTERSECTION'));
  assert.ok(inspectSheet(sheets[0])[0].message.includes('模拟发票.pdf'));
  state = arrange(state, { type: 'undo' });
  sheets = materialize(state.plan, state.files);
  assert.deepEqual(inspectSheet(sheets[0]), []);
});

test('real reducer: cross-page swap uses destination settings and undo restores both sheets', () => {
  const file = { id: 'f', pages: Array.from({ length: 4 }, () => invoice()) };
  let state = arrange(initialArrangement(), { type: 'files', update: () => [file] });
  const [a, b] = state.plan.map(p => p.id);
  state = arrange(state, { type: 'settings', sheetId: b, patch: { orientation: 'landscape', paper: 'A5' } });
  const before = state.plan;
  state = arrange(state, { type: 'move', from: { id: a, index: 0 }, to: { id: b, index: 0 }, placement: center });
  assert.equal(state.plan[0].cells[0].key, 'f:2');
  assert.equal(state.plan[1].cells[0].key, 'f:0');
  const issues = inspectSheets(materialize(state.plan, state.files));
  const cut = issues.find(i => i.code === 'CUT_INTERSECTION');
  assert.equal(cut.pageNumber, 2);
  assert.equal(cut.axis, 'x');
  near(cut.cutAtMM, 105);
  state = arrange(state, { type: 'undo' });
  assert.deepEqual(state.plan, before);
  assert.deepEqual(inspectSheets(materialize(state.plan, state.files)), []);
});

test('real reducer: settings change and rotate recompute from the current materialized slots', () => {
  const file = { id: 'a', pages: [invoice()] };
  let state = arrange(initialArrangement(), { type: 'files', update: () => [file] });
  const id = state.plan[0].id, addr = { id, index: 0 };
  state = arrange(state, { type: 'move', from: addr, to: addr, placement: center });
  assert.deepEqual(codes(inspectSheets(materialize(state.plan, state.files))), ['CUT_INTERSECTION']);
  state = arrange(state, { type: 'settings', sheetId: id, patch: { cut: false } });
  assert.deepEqual(inspectSheets(materialize(state.plan, state.files)), []);
  state = arrange(state, { type: 'files', update: fs => fs.map(f => ({ ...f, turn: 90 })) });
  assert.equal(materialize(state.plan, state.files)[0].items[0].turn, 90);
  state = arrange(state, { type: 'settings', sheetId: id, patch: { cut: true } });
  assert.deepEqual(codes(inspectSheets(materialize(state.plan, state.files))), ['CUT_INTERSECTION']);
});

test('inspection is read-only and does not snap or remove invoice placement', () => {
  const item = Object.freeze(invoice({ placement: Object.freeze(center) }));
  const s = Object.freeze(sheet(Object.freeze([item, null])));
  const before = JSON.stringify(s);
  inspectSheet(s);
  assert.equal(JSON.stringify(s), before);
});
