import React, { useRef, useState } from 'react';
import { Grip, Move, Undo2 } from 'lucide-react';
import { geometry, layouts, position } from './print-layout';
import { Sheet } from './Preview';
import { inspectSheet } from './layout-safety.js';
import { LayoutWarnings } from './LayoutWarnings';

const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
const address = (id, index) => ({ id, index });
const matches = (a, b) => a && b && a.id === b.id && a.index === b.index;
function boxStyle({ x, top, width, height }, grid) {
  return { left: x / grid.width * 100 + '%', top: top / grid.height * 100 + '%',
    width: width / grid.width * 100 + '%', height: height / grid.height * 100 + '%' };
}
function cellBox(index, grid) {
  return { x: grid.margin + index % grid.columns * (grid.cellW + grid.gap),
    top: grid.margin + Math.floor(index / grid.columns) * (grid.cellH + grid.gap),
    width: grid.cellW, height: grid.cellH };
}

function Board({ sheet, sheets, otherId, choose, selected, target, start, activate, changeLayout }) {
  const { id, items, options } = sheet;
  const issues = id === 'new' ? [] : inspectSheet(sheet, sheets.findIndex(s => s.id === id) + 1);
  const grid = geometry(options);
  return <section className="editor-board">
    <div className="board-heading">
      <select aria-label="编辑页码" value={id} onChange={e => choose(e.target.value)}>
        {sheets.map((s, i) => <option key={s.id} value={s.id} disabled={s.id === otherId}>第 {i + 1} 页</option>)}
        {otherId !== 'new' && <option value="new">新建一页</option>}
      </select>
      {id === 'new' ? <span>{options.perSheet} 张 · 拖入后建页</span> :
        <select aria-label="本页排布" value={options.perSheet} onChange={e => changeLayout(id, Number(e.target.value))}>
          {layouts.map(({ count }) => <option key={count} value={count}>{count === 8 ? '纵向 ' : count === 9 ? '横向 ' : ''}{count} 张</option>)}
        </select>}
    </div>
    <div className="editor-bed"><div className="editor-paper" data-paper={id}
      style={{ aspectRatio: grid.width + '/' + grid.height, '--paper-ratio': grid.width / grid.height }}>
      <Sheet items={items} options={options} width="100%"/>
      {items.map((item, i) => {
        const here = address(id, i);
        return <button key={'cell' + i} className={'cell-target' + (matches(target, here) ? ' targeted' : '')}
          style={boxStyle(cellBox(i, grid), grid)} aria-label={'票位 ' + (i + 1) + (item ? '' : '，空位')}
          onClick={() => activate(here)}><span>{i + 1}</span></button>;
      })}
      {items.map((item, i) => {
        if (!item) return null;
        const here = address(id, i), label = item.doc.name + ' · 原稿第 ' + (item.index + 1) + ' 页';
        return <button key={item.key} className={'invoice-grip' + (matches(selected, here) ? ' picked' : '') + (matches(target, here) ? ' targeted' : '')}
          data-invoice-index={i} aria-pressed={!!matches(selected, here)} aria-label={label} title={label} style={boxStyle(position(item, i, grid), grid)}
          onPointerDown={e => start(e, here)} onClick={() => activate(here)}/>;
      })}
    </div></div>
    <LayoutWarnings issues={issues} title="本页排版风险"/>
  </section>;
}

export function LayoutEditor({ sheets, options, page, dispatch, canUndo }) {
  const [left, setLeft] = useState(sheets[page].id);
  const [right, setRight] = useState((sheets[page + 1] || sheets[page - 1])?.id || 'new');
  const [mode, setMode] = useState('grid'), [selected, select] = useState(null);
  const [hover, setHover] = useState(null), [message, setMessage] = useState('');
  const drag = useRef(null), suppressClick = useRef(false);
  const blank = { id: 'new', options, items: Array(options.perSheet).fill(null) };
  const find = id => id === 'new' ? blank : sheets.find(sheet => sheet.id === id);
  const first = find(left) || sheets[0];
  const second = (right !== first.id && find(right)) || sheets.find(s => s.id !== first.id) || blank;

  function move(from, to, placement) {
    if (!from || !to) return;
    const dest = find(to.id);
    if (!dest || !find(from.id)?.items[from.index]) return;
    const newId = to.id === 'new' ? crypto.randomUUID() : undefined;
    dispatch({ type: 'move', from, to, placement, newId });
    if (newId) {
      if (first.id === 'new') setLeft(newId);
      else setRight(newId);
    }
    const index = sheets.findIndex(s => s.id === to.id);
    setMessage(to.id === 'new' ? '已将发票移至新页' : '已调整第 ' + (index + 1) + ' 页的发票位置');
    select(null);
  }
  function activate(here) {
    if (matches(selected, here)) { select(null); return; }
    if (selected) move(selected, here);
    else if (find(here.id)?.items[here.index]) { select(here); setMessage('已选中发票，可点击目标票位'); }
  }
  function start(e, from) {
    if (e.button !== 0 || !e.isPrimary) return;
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current = { from, pointer: e.pointerId, x: e.clientX, y: e.clientY,
      ax: clamp((e.clientX - rect.left) / rect.width), ay: clamp((e.clientY - rect.top) / rect.height) };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function hit(e, d) {
    const element = document.elementFromPoint(e.clientX, e.clientY);
    const paper = element?.closest('[data-paper]');
    if (!paper) return null;
    const sheet = find(paper.dataset.paper), grid = geometry(sheet.options);
    const rect = paper.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * grid.width;
    const y = (e.clientY - rect.top) / rect.height * grid.height;
    const col = clamp(Math.floor((x - grid.margin + grid.gap / 2) / (grid.cellW + grid.gap)), 0, grid.columns - 1);
    const row = clamp(Math.floor((y - grid.margin + grid.gap / 2) / (grid.cellH + grid.gap)), 0, sheet.items.length / grid.columns - 1);
    let index = row * grid.columns + col;
    const targetInvoice = element.closest('[data-invoice-index]');
    if (targetInvoice) {
      const occupied = Number(targetInvoice.dataset.invoiceIndex);
      if (!matches(d.from, address(sheet.id, occupied))) index = occupied;
    }
    if (mode === 'free' && d.from.id === sheet.id) index = d.from.index;
    const to = address(sheet.id, index);
    if (mode !== 'free') return { to };
    const item = find(d.from.id).items[d.from.index], size = position(item, index, grid);
    const travelX = grid.width - 2 * grid.margin - size.width, travelY = grid.height - 2 * grid.margin - size.height;
    const placement = { x: travelX > 0 ? clamp((x - d.ax * size.width - grid.margin) / travelX) : 0,
      y: travelY > 0 ? clamp((y - d.ay * size.height - grid.margin) / travelY) : 0 };
    const preview = position({ ...item, placement }, index, grid);
    return { to, placement, preview: { left: rect.left + preview.x / grid.width * rect.width,
      top: rect.top + preview.top / grid.height * rect.height,
      width: size.width / grid.width * rect.width, height: size.height / grid.height * rect.height } };
  }
  function track(e) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer || (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4)) return;
    d.moved = true; select(d.from); setHover(hit(e, d));
  }
  function finish(e) {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null; setHover(null);
    if (!d.moved) return;
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    const result = hit(e, d);
    if (result) move(d.from, result.to, result.placement);
    else select(null);
  }
  function clearSelection() { select(null); setHover(null); setMessage(''); drag.current = null; }
  function changeLayout(id, perSheet) {
    clearSelection();
    dispatch({ type: 'settings', sheetId: id, patch: { perSheet } });
    setMessage('已更新本页排布，多出的发票会排到后续新页');
  }
  const props = { sheets, selected, target: hover?.to, start, activate, changeLayout };
  return <div className="layout-editor" onPointerMove={track} onPointerUp={finish} onPointerCancel={clearSelection}
    onClickCapture={e => { if (suppressClick.current) { e.preventDefault(); e.stopPropagation(); } }}>
    <div className="editor-tools"><div className="editor-modes" role="group" aria-label="拖动方式">
      <button aria-pressed={mode === 'grid'} onClick={() => { clearSelection(); setMode('grid'); }}><Grip size={15}/>按票位移动</button>
      <button aria-pressed={mode === 'free'} onClick={() => { clearSelection(); setMode('free'); }}><Move size={15}/>自由移动</button>
    </div><button className="subtle" disabled={!canUndo} onClick={() => { clearSelection(); dispatch({ type: 'undo' }); setMessage('已撤销上一步'); }}><Undo2 size={15}/>撤销</button></div>
    <p className="editor-hint">{mode === 'grid' ? '拖到空位即可移入，拖到已有发票的位置会交换。也可以先点发票，再点目标票位。' : '在纸上拖动发票可微调位置。跨页拖到已有发票的票位会交换两张发票。'}</p>
    <div className="editor-boards">
      <Board {...props} sheet={first} otherId={second.id} choose={id => { if (selected?.id === first.id) select(null); setLeft(id); }}/>
      <Board {...props} sheet={second} otherId={first.id} choose={id => { select(selected?.id === second.id ? null : selected); setRight(id); }}/>
    </div>
    {hover?.preview && <div aria-hidden="true" className="drag-outline" style={hover.preview}/>}
    <p className="editor-feedback" role="status">{message || '可用页码选择不相邻的两页。关闭后，改动会保留在打印预览中。'}</p>
  </div>;
}
