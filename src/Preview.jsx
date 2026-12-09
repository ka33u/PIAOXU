import React from 'react';
import { ChevronLeft, ChevronRight, Maximize2, ScanLine } from 'lucide-react';
import { geometry, position } from './documents';

function TemplateTicket() {
  return <div className="template-ticket"><div className="ticket-head"><i/><b>电子发票</b><span/></div><div className="ticket-grid"/><div className="ticket-line"/><span className="ticket-stamp">示例</span></div>;
}

export function Sheet({ slots, options, page }) {
  const grid = geometry(options);
  const shown = slots.slice(page * options.perSheet, (page + 1) * options.perSheet);
  const entries = slots.length ? shown : Array.from({length: options.perSheet}, () => ({ width: 610, height: 318 }));
  return <div className="sheet" style={{aspectRatio:grid.width+'/'+grid.height}} aria-label={slots.length ? '合并打印页面预览' : '空白布局示意'}>
    {options.cut && grid.rows === 2 && <i className="cut horizontal"/>}
    {options.cut && grid.columns === 2 && <i className="cut vertical"/>}
    {entries.map((item, idx) => {
      const p = position(item, idx, grid);
      const style = {left:p.x/grid.width*100+'%',top:p.top/grid.height*100+'%',width:p.width/grid.width*100+'%',height:p.height/grid.height*100+'%'};
      return <div className="sheet-item" key={idx} style={style}>{item.thumb ? <img alt={item.doc.name+' 第 '+(item.index+1)+' 页'} src={item.thumb}/> : <TemplateTicket/>}</div>;
    })}
  </div>;
}

export function Preview({ slots, options, page, setPage, onExpand, large = false }) {
  const count = Math.ceil(slots.length / options.perSheet);
  return <section className={'card preview'+(large?' expanded':'')}>
    <div className="card-head"><h2><ScanLine/>打印预览</h2>{!large && <button className="subtle" onClick={onExpand}><Maximize2 size={15}/>放大</button>}</div>
    <div className="preview-stage"><span className="paper-label">{count?'A4':'布局示意'}</span><Sheet slots={slots} options={options} page={page}/></div>
    <div className="preview-foot"><span>A4 · {options.orientation==='portrait'?'纵向':'横向'} · 每页 {options.perSheet} 张</span>
      <div><button aria-label="上一页" disabled={page<=0} onClick={()=>setPage(page-1)}><ChevronLeft size={16}/></button><span>{count?page+1:0} / {count}</span><button aria-label="下一页" disabled={page+1>=count} onClick={()=>setPage(page+1)}><ChevronRight size={16}/></button></div>
    </div>
  </section>;
}
