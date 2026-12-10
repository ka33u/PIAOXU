import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Expand, Maximize2, Move, Minus, Plus, Printer, ScanLine } from 'lucide-react';
import { geometry, position } from './print-layout';
import { inspectSheet, CUT_STROKE_PT } from './layout-safety.js';
import { LayoutWarnings } from './LayoutWarnings';
import { renderProof } from './documents';

export function useSheetProof(sheet) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!sheet) return;
    const controller = new AbortController();
    let url;
    const timer = setTimeout(async () => {
      try {
        const image = await renderProof(sheet, controller.signal);
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(image);
        setResult({ sheet, url });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ sheet, error: true });
      }
    }, 140);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [sheet]);
  return result && result.sheet === sheet ? result : null;
}

function TemplateTicket() {
  return <div className="template-ticket"><div className="ticket-head"><i/><b>电子发票</b><span/></div><div className="ticket-grid"/><div className="ticket-line"/><span className="ticket-stamp">示例</span></div>;
}

export function Sheet({ items, options, proof, width }) {
  const grid = geometry(options);
  const entries = items || Array.from({ length: options.perSheet }, () => ({ width: 610, height: 318, turn: 0 }));
  return <div className="sheet" style={{ width, aspectRatio: grid.width + '/' + grid.height }}
    aria-label={items ? '合并打印页面预览' : '空白布局示意'}>
    {proof?.url ? <img className="print-proof" alt="实际 PDF 打印稿" src={proof.url}/> :
      <>
        <svg className="sheet-rules" viewBox={'0 0 ' + grid.width + ' ' + grid.height} aria-hidden="true">
          {grid.cuts.map(([x1, y1, x2, y2], i) => <line key={i} {...{ x1, y1, x2, y2 }} stroke="#aaaab3" strokeWidth={CUT_STROKE_PT} strokeDasharray="3 3"/>)}
        </svg>
        {entries.map((item, i) => {
          if (!item) return null;
          const pos = position(item, i, grid);
          const style = { left: pos.x / grid.width * 100 + '%', top: pos.top / grid.height * 100 + '%',
            width: pos.width / grid.width * 100 + '%', height: pos.height / grid.height * 100 + '%' };
          const sideways = item.turn === 90 || item.turn === 270;
          const imageStyle = {
            width: sideways ? pos.height / pos.width * 100 + '%' : '100%',
            height: sideways ? pos.width / pos.height * 100 + '%' : '100%',
            transform: 'translate(-50%, -50%) rotate(' + item.turn + 'deg)',
          };
          return <div className="sheet-item" key={i} style={style}>{item.thumb ?
            <img alt={item.doc.name + ' 第 ' + (item.index + 1) + ' 页'} src={item.thumb} style={imageStyle}/> : <TemplateTicket/>}</div>;
        })}
      </>}
  </div>;
}

function PaperStage({ items, options, proof, zoom, large, page }) {
  const viewport = useRef(null);
  const [size, setSize] = useState({ w: 260, h: 280 });
  const grid = geometry(options);
  useLayoutEffect(() => {
    const el = viewport.current;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { viewport.current?.scrollTo(0, 0); }, [page, options.paper, options.orientation]);
  const pad = large ? 22 : 15;
  const width = Math.max(1, Math.min(size.w - 2 * pad, (size.h - 2 * pad) * grid.width / grid.height)) * zoom;
  return <div className="proof-stage">
    <span className="paper-label">{!items ? '布局示意' : proof?.error ? '快速预览' : proof?.url ? '打印稿' : '正在生成打印稿…'}</span>
    <div className="proof-scroll" ref={viewport} tabIndex={large ? 0 : undefined} aria-label={large ? '可滚动的打印预览' : undefined}>
      <div className="paper-bed" style={{ minWidth: width + pad * 2, minHeight: width * grid.height / grid.width + pad * 2 }}>
        <Sheet {...{ items, options, proof, width }}/>
      </div>
    </div>
  </div>;
}

function PageNumber({ page, count, setPage }) {
  const number = count ? page + 1 : 0;
  const [value, setValue] = useState(String(number));
  useEffect(() => setValue(String(number)), [number]);
  function jump() {
    const parsed = Number(value);
    const next = value.trim() && Number.isSafeInteger(parsed) ? Math.max(1, Math.min(count, parsed)) : number;
    setValue(String(next));
    if (count) setPage(next - 1);
  }
  return <div className="page-number">
    <button aria-label="上一页" disabled={page <= 0} onClick={() => setPage(page - 1)}><ChevronLeft size={17}/></button>
    <input type="text" inputMode="numeric" aria-label="预览页码" disabled={!count} value={value}
      onChange={e => setValue(e.target.value)} onBlur={jump} onFocus={e => e.target.select()}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>
    <span>/ {count}</span>
    <button aria-label="下一页" disabled={page + 1 >= count} onClick={() => setPage(page + 1)}><ChevronRight size={17}/></button>
  </div>;
}

const zoomSteps = [0.75, 1, 1.25, 1.5, 2, 3];
export function Preview({ sheets, options, proof, page, setPage, onExpand, onEdit, outputCurrent, busy, large = false }) {
  const [zoomIndex, setZoomIndex] = useState(1);
  const items = sheets[page]?.items, count = sheets.length;
  const issues = items ? inspectSheet(sheets[page], page + 1) : [];
  const firstThumb = Math.max(0, Math.min(page - 2, count - 5));
  const thumbs = sheets.slice(firstThumb, firstThumb + 5);
  useEffect(() => {
    if (!large) return;
    function handleKey(event) {
      if (['INPUT','SELECT','TEXTAREA'].includes(event.target.tagName)) return;
      if (event.key === 'ArrowRight' && page + 1 < count) { event.preventDefault(); setPage(page + 1); }
      if (event.key === 'ArrowLeft' && page > 0) { event.preventDefault(); setPage(page - 1); }
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [large, page, count, setPage]);
  return <section className={'card preview print-review' + (large ? ' expanded' : '')}>
    {!large && <div className="card-head"><h2><ScanLine/>打印预览</h2><div className="head-tools"><button className="text-btn" disabled={!count || !!busy} onClick={onEdit}><Move size={15}/>编辑排版</button><button className="subtle" onClick={onExpand}><Maximize2 size={15}/>放大</button></div></div>}
    {large && <div className="proof-toolbar"><span>{options.paper} · {options.orientation === 'portrait' ? '纵向' : '横向'}</span>
      <div className="zoom-tools">
        <button disabled={!count || !!busy} onClick={onEdit}><Move size={14}/>编辑排版</button>
        <button aria-label="缩小预览" disabled={!zoomIndex} onClick={() => setZoomIndex(zoomIndex - 1)}><Minus size={16}/></button>
        <output aria-label="预览缩放">{Math.round(zoomSteps[zoomIndex] * 100)}%</output>
        <button aria-label="放大预览" disabled={zoomIndex === zoomSteps.length - 1} onClick={() => setZoomIndex(zoomIndex + 1)}><Plus size={16}/></button>
        <button onClick={() => setZoomIndex(1)}><Expand size={14}/>适应页面</button>
      </div>
    </div>}
    <PaperStage {...{ items, options, proof, large, page }} zoom={large ? zoomSteps[zoomIndex] : 1}/>
    <LayoutWarnings issues={issues} title="本页排版风险"/>
    {proof?.error && <p className="range-error" role="status">打印稿预览生成失败，当前显示文件缩略图。</p>}
    <div className="preview-foot"><span>{options.paper} · {options.orientation === 'portrait' ? '纵向' : '横向'} · 每页 {options.perSheet} 张</span><PageNumber {...{ page, count, setPage }}/></div>
    {count > 1 && <div className="sheet-strip" aria-label="排版页缩略图">
      {thumbs.map((sheet, i) => {
        const index = firstThumb + i;
        return <button key={index} onClick={() => setPage(index)} aria-label={'查看第 ' + (index + 1) + ' 页'} aria-current={page === index ? 'page' : undefined}>
          <span aria-hidden="true" className="mini-bed"><Sheet items={sheet.items} options={sheet.options} width={sheet.options.orientation === 'portrait' ? 21 : 34}/></span>
          第 {index + 1} 页
        </button>;
      })}
    </div>}
    {large && items && <footer className="proof-actions"><div className="proof-manifest">
      <b>本页原稿</b><ul>{items.filter(Boolean).map(slot => <li key={slot.doc.id + '-' + slot.index}>{slot.doc.name} · 第 {slot.index + 1} 页</li>)}</ul>
    </div><div><button className="secondary" disabled={!!busy || !!issues.length} onClick={() => outputCurrent('download')}><Download size={15}/>导出本页</button>
      <button className="primary" disabled={!!busy || !!issues.length} onClick={() => outputCurrent('print')}><Printer size={15}/>打印本页</button></div></footer>}
    {large && busy && <p className="proof-status" role="status">{busy}</p>}
  </section>;
}
