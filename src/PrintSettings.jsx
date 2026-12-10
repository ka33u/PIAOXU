import React, { useEffect, useId, useState } from 'react';
import { Bookmark, Check, ChevronDown, Download, Printer, RotateCcw, Scissors, SlidersHorizontal } from 'lucide-react';
import { defaults, geometry, layouts, papers, savePreferences } from './print-layout';
import { LayoutWarnings } from './LayoutWarnings';

function Millimetres({ label, value, max, change, disabled }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  function commit() {
    const number = draft.trim() === '' ? value : Number(draft);
    const next = Number.isFinite(number) ? Math.max(0, Math.min(max, Math.round(number))) : value;
    setDraft(String(next));
    change(next);
  }
  return <label className="field">{label}
    <span className="unit-input"><input aria-label={label} type="number" inputMode="numeric" min="0" max={max}
      value={draft} disabled={disabled} onBlur={commit} onChange={event => {
        const text = event.target.value, next = Number(text);
        setDraft(text);
        if (text && Number.isInteger(next) && next >= 0 && next <= max) change(next);
      }}/><span aria-hidden="true">mm</span></span>
  </label>;
}

export function PrintSettings({ options, apply, scope, setScope, mixedSize, outputOptions, outputIssues = [], total, current, range, setRange, selected, busy, output, notify }) {
  const rangeHint = useId();
  const grid = geometry(outputOptions);
  function change(key, value) {
    apply({ [key]: value });
  }
  function remember() {
    try { savePreferences(options); notify('已保存为本机的常用排版'); }
    catch { notify('浏览器未允许保存设置'); }
  }
  function reset() {
    apply(defaults);
    if (scope === 'page' && total) { notify('本页已恢复默认排版'); return; }
    setRange({ mode: 'all', text: '' });
    try { savePreferences(defaults); } catch { /* Current settings still reset. */ }
    notify('已恢复默认排版');
  }
  return <section className="card settings">
    <div className="card-head"><h2><SlidersHorizontal/>排版设置</h2>
      <button className="subtle reset" onClick={reset} disabled={busy} title="恢复默认排版设置" aria-label="恢复默认排版设置"><RotateCcw size={15}/></button>
    </div>
    <div className="scope-row"><span>设置应用到</span><div role="group" aria-label="设置应用范围">
      <button disabled={busy} aria-pressed={!total || scope === 'all'} onClick={() => setScope('all')}>全部页</button>
      <button disabled={busy || !total} aria-pressed={!!total && scope === 'page'} onClick={() => setScope('page')}>仅本页{total ? ' · ' + (current + 1) : ''}</button>
    </div></div>
    <fieldset disabled={busy}><legend>每页发票数</legend><div className="layouts">
      {layouts.map(layout => {
        const { count } = layout;
        const orientation = layout[options.orientation] ? options.orientation : (count === 8 ? 'portrait' : 'landscape');
        const columns = layout[orientation];
        const selected = options.perSheet === count;
        return <button key={count} aria-pressed={selected} className={selected ? 'selected' : ''}
          title={count / columns + ' 行 × ' + columns + ' 列'} onClick={() => change('perSheet', count)}>
          <span aria-hidden="true" className={'layout-icon ' + orientation} style={{ gridTemplateColumns: 'repeat(' + columns + ', 1fr)' }}>
            {Array.from({ length: count }, (_, i) => <i key={i}/>)}
          </span>
          <span>{count === 8 ? '纵向 ' : count === 9 ? '横向 ' : ''}{count} 张</span>{selected && <Check className="layout-check" size={12}/>}
        </button>;
      })}
    </div>{scope === 'page' && total > 0 && <p className="editor-hint">增加票位会留出空位。减少票位时，多出的发票会排到后续新页。</p>}</fieldset>
    <div className="setting-selects">
      <label className="field">纸张大小<select disabled={busy} value={options.paper} onChange={e => change('paper', e.target.value)}>
        {Object.keys(papers).map(key => <option key={key}>{key}</option>)}
      </select></label>
      <label className="field">纸张方向<select disabled={busy} value={options.orientation} onChange={e => change('orientation', e.target.value)}>
        <option value="portrait">纵向</option><option value="landscape">横向</option>
      </select></label>
      <Millimetres label="页边距" max={30} value={options.margin} change={v => change('margin', v)} disabled={busy}/>
      <Millimetres label="票间距" max={20} value={options.gap} change={v => change('gap', v)} disabled={busy || options.perSheet === 1}/>
    </div>
    <label className="toggle-row"><span><Scissors size={16}/>显示裁切线</span>
      <input disabled={busy || options.perSheet === 1} type="checkbox" checked={options.cut && options.perSheet > 1} onChange={e => change('cut', e.target.checked)}/><i/>
    </label>
    <details className="fine-settings"><summary>缩放与常用设置<ChevronDown size={15}/></summary>
      <label className="scale-field"><span>票面缩放 <output>{options.scale}%</output></span>
        <input aria-label="票面缩放" type="range" min="50" max="100" step="1" value={options.scale} disabled={busy} onChange={e => change('scale', Number(e.target.value))}/>
      </label>
      <p>100% 为保持比例并尽量填满票位。</p>
      <button className="text-btn" disabled={busy} onClick={remember}><Bookmark size={14}/>保存为常用排版</button>
    </details>
    <div className="output print-output">
      <label className="field">输出范围<select disabled={busy} value={range.mode}
        onChange={e => setRange({ ...range, mode: e.target.value })}>
        <option value="all">全部排版页</option><option value="current">当前预览页{total ? '（第 ' + (current + 1) + ' 页）' : ''}</option><option value="custom">自定义页码</option>
      </select></label>
      {range.mode === 'custom' && <div className="range-field">
        <input aria-label="自定义页码" aria-describedby={rangeHint} aria-invalid={!!selected.error}
          value={range.text} disabled={busy} placeholder="例如 1, 3–5" onChange={e => setRange({ ...range, text: e.target.value })}/>
        <p id={rangeHint} className={selected.error ? 'range-error' : ''}>{selected.error || '按排版页码选取，重复页只输出一次。'}</p>
      </div>}
      <div className="output-estimate"><span>输出 <b>{selected.indexes.length}</b> / {total} 页</span><span>{mixedSize ? '按各页纸张尺寸输出' : grid.widthMM + ' × ' + grid.heightMM + ' mm'}</span></div>
      <LayoutWarnings issues={outputIssues} title="输出范围存在风险，已禁止输出"/>
      <div className="output-buttons"><button className="primary" disabled={!selected.indexes.length || busy || !!outputIssues.length} onClick={() => output('download')}><Download size={16}/>导出 PDF</button>
        <button className="secondary" disabled={!selected.indexes.length || busy || !!outputIssues.length} onClick={() => output('print')}><Printer size={16}/>打印</button></div>
    </div>
  </section>;
}
