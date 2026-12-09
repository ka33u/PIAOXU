import assert from 'node:assert/strict';
import test from 'node:test';
import { defaults, geometry, outputPages, papers, position } from '../src/print-layout.js';

import { arrange, initialArrangement, materialize } from '../src/arrangement.js';

test('page ranges use imposed page numbers, normalize input, and preserve print order', () => {
  assert.deepEqual(outputPages('custom', '５，1、3–4,3', 0, 5).indexes, [0, 2, 3, 4]);
  for (const invalid of ['', '0', '3-2', '2.5', '2,', '4-99999999999', '2-3-4']) {
    const result = outputPages('custom', invalid, 0, 5);
    assert.deepEqual(result.indexes, []);
    assert.ok(result.error);
  }
  assert.deepEqual(outputPages('current', '', 3, 5).indexes, [3]);
  assert.deepEqual(outputPages('all', '', 0, 0).indexes, []);
});

test('multi-page files and a partially filled last sheet keep their source page indexes', () => {
  const page = { width: 300, height: 120 };
  const first = { name: 'first', id: 'a', turn: 90, pages: [page, page, page] };
  const second = { name: 'second', id: 'b', pages: [page, page] };
  const { plan, files } = arrange(initialArrangement(), { type: 'files', update: () => [first, second] });
  const sheets = materialize(plan, files);
  assert.deepEqual(sheets.map(sheet => sheet.items.filter(Boolean).map(s => [s.doc.name, s.index, s.turn])), [
    [['first', 0, 90], ['first', 1, 90]],
    [['first', 2, 90], ['second', 0, 0]],
    [['second', 1, 0]],
  ]);
});

test('all paper sizes fit rotated and scaled content inside their printable cells', () => {
  for (const paper of Object.keys(papers)) {
    for (const orientation of ['landscape', 'portrait']) {
      for (const perSheet of [1, 2, 4, 6, orientation === 'portrait' ? 8 : 9]) {
        const options = { ...defaults, paper, orientation, perSheet, gap: 20, margin: 30, scale: 75 };
        const grid = geometry(options);
        assert.equal(grid.cuts.length, ({ 1: 0, 2: 1, 4: 2, 6: 3, 8: 4, 9: 4 })[perSheet]);
        assert.deepEqual(geometry({ ...options, cut: false }).cuts, []);
        assert.ok(grid.cellW > 0 && grid.cellH > 0);
        const sizes = orientation === 'portrait' ? papers[paper] : papers[paper].toReversed();
        assert.deepEqual([grid.widthMM, grid.heightMM], sizes);
        for (let i = 0; i < perSheet; i++) {
          for (const turn of [0, 90, 180, 270]) {
            const p = position({ width: 620, height: 200, turn }, i, grid);
            const left = grid.margin + i % grid.columns * (grid.cellW + grid.gap);
            const top = grid.margin + Math.floor(i / grid.columns) * (grid.cellH + grid.gap);
            assert.ok(p.x >= left && p.top >= top);
            assert.ok(p.x + p.width <= left + grid.cellW && p.top + p.height <= top + grid.cellH);
            assert.ok(Math.abs(p.width / p.height - (turn % 180 ? 200 / 620 : 620 / 200)) < 1e-10);
          }
        }
      }
    }
  }
});

test('six-up changes columns with orientation and centers every cut in its gutter', () => {
  for (const orientation of ['portrait', 'landscape']) {
    const grid = geometry({ ...defaults, orientation, perSheet: 6, margin: 15, gap: 8 });
    const columns = orientation === 'portrait' ? 2 : 3;
    const rows = 6 / columns;
    assert.equal(grid.columns, columns);
    const horizontal = grid.cuts.filter(([, y, , endY]) => y === endY);
    const vertical = grid.cuts.filter(([x, , endX]) => x === endX);
    assert.equal(horizontal.length, rows - 1);
    assert.equal(vertical.length, columns - 1);
    horizontal.forEach(([x, y, endX], i) => {
      assert.equal(x, grid.margin);
      assert.equal(endX, grid.width - grid.margin);
      assert.ok(Math.abs(y - (grid.margin + (i + 1) * grid.cellH + (i + .5) * grid.gap)) < 1e-8);
    });
    vertical.forEach(([x, y, , endY], i) => {
      assert.equal(y, grid.margin);
      assert.equal(endY, grid.height - grid.margin);
      assert.ok(Math.abs(x - (grid.margin + (i + 1) * grid.cellW + (i + .5) * grid.gap)) < 1e-8);
    });
  }
});

test('per-page layouts preserve other sheets and every original across edits', () => {
  const file = { id: 'f', pages: Array(20).fill({ width: 240, height: 100 }) };
  let s = arrange(initialArrangement(), { type: 'files', update: () => [file] });
  const change = action => { s = arrange(s, action); };
  change({ type: 'settings', patch: { perSheet: 8 } });
  const ids = s.plan.map(p => p.id);
  change({ type: 'settings', sheetId: ids[1], patch: { perSheet: 9 } });
  assert.deepEqual(s.plan.map(p => [p.options.perSheet, p.options.orientation]), [[8,'portrait'],[9,'landscape'],[8,'portrait']]);
  const target = { id: ids[1], index: 8 };
  change({ type: 'move', from: { id: ids[0], index: 0 }, to: target, placement: { x: 1, y: 0 } });
  assert.equal(s.plan[0].cells[0], null);
  assert.equal(s.plan[1].cells[8].key, 'f:0');
  const page = materialize(s.plan, s.files)[1];
  const grid = geometry(page.options);
  const placed = position(page.items[8], 8, grid);
  assert.equal(placed.top, grid.margin);
  assert.ok(Math.abs(placed.x + placed.width - (grid.width - grid.margin)) < 1e-8);
  change({ type: 'move', from: { id: ids[0], index: 1 }, to: target });
  assert.equal(s.plan[0].cells[1].key, 'f:0');
  assert.equal(s.plan[1].cells[8].key, 'f:1');
  change({ type: 'undo' });
  assert.equal(s.plan[0].cells[1].key, 'f:1');
  change({ type: 'settings', sheetId: ids[1], patch: { perSheet: 2 } });
  assert.equal(s.plan[0].id, ids[0]);
  assert.equal(s.plan.at(-1).id, ids[2]);
  assert.deepEqual(s.plan.flatMap(p => p.cells.filter(Boolean).map(c => c.key)).sort(), file.pages.map((_, i) => 'f:' + i).sort());
  change({ type: 'files', update: files => [...files, { id: 'z', pages: file.pages.slice(0,2) }] });
  assert.equal(s.plan[0].cells[0], null);
  assert.equal(s.plan.at(-1).cells[4].key, 'z:0');
  change({ type: 'files', update: files => files.filter(f => f.id === 'z') });
  assert.deepEqual(s.plan.flatMap(p => p.cells.filter(Boolean).map(c => c.key)), ['z:0', 'z:1']);
});

test('moving the last invoice off a sheet removes the empty page and undo restores it', () => {
  let s = arrange(initialArrangement(), { type: 'files', update: () => [{ id: 'a', pages: [{}, {}, {}] }] });
  const original = s.plan;
  s = arrange(s, { type: 'move', from: { id: original[1].id, index: 0 }, to: { id: 'new', index: 1 }, newId: 'new-sheet' });
  assert.deepEqual(s.plan.map(p => p.id), [original[0].id, 'new-sheet']);
  assert.deepEqual(s.plan[1].cells, [null, { key: 'a:2' }]);
  assert.deepEqual(arrange(s, { type: 'undo' }).plan, original);
});
