import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Printer, CopyCheck, FilePenLine, Sheet, HelpCircle, ShieldCheck, ChevronRight,
  Upload, Files, Trash2, FileText, FolderOpen, GripVertical, ChevronUp,
  ChevronDown, X, BookOpen, Sparkles,
  LoaderCircle, Plus, CircleCheck, LayoutGrid, Menu, FileImage, RotateCw, ArrowDownWideNarrow,
} from 'lucide-react';
import { download, importDocument, mergePDF, preparePrint } from './documents';
import { loadPreferences, outputPages } from './print-layout';
import { inspectSheets } from './layout-safety.js';
import { arrange, initialArrangement, materialize } from './arrangement';
import { LayoutEditor } from './LayoutEditor';
import { PrintSettings } from './PrintSettings';
import { Preview, useSheetProof } from './Preview';
import { Duplicates, Rename, Ledger, EditForm } from './Tools';
import './style.css';

const tools = {
  print: { name:'合并打印', title:'发票合并打印', icon:Printer, en:'PRINT STUDIO', desc:'按纸张大小合并多份发票，核对排版后打印或导出指定页。' },
  dedupe: { name:'发票查重', title:'发票查重', icon:CopyCheck, en:'DUPLICATE CHECK', desc:'对比队列中的文件内容与发票号码，找出重复导入的发票。' },
  rename: { name:'批量重命名', title:'批量重命名', icon:FilePenLine, en:'FILE ORGANIZER', desc:'按统一规则整理文件名，将原始发票打包下载。' },
  ledger: { name:'发票台账', title:'发票台账', icon:Sheet, en:'INVOICE REGISTER', desc:'核对并补录发票信息，一次导出为 Excel 台账。' },
};
const sampleNames=['办公用品','交通出行','住宿服务'];
function initialTool(){return Object.hasOwn(tools,location.hash.slice(1)) ? location.hash.slice(1) : 'print';}
function messageOf(err){
  if(err?.name==='PasswordException') return 'PDF 受密码保护，请先解锁后导入';
  if(err?.name==='InvalidPDFException') return 'PDF 已损坏或格式不完整';
  return err?.message || '处理失败，请重试';
}

function Modal({ title, close, children, wide=false }) {
  const ref=useRef(null);
  useEffect(()=>{
    const d=ref.current; d.showModal();
    const overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    return ()=>{d.close();document.body.style.overflow=overflow;};
  },[]);
  return <dialog ref={ref} className={wide?'wide':''} onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}} aria-label={title}><div className="modal-inner"><div className="modal-head"><h2>{title}</h2><button className="icon-btn" aria-label="关闭" onClick={close}><X size={19}/></button></div>{children}</div></dialog>;
}

function ImportBox({ choose, add, sample, busy, compact }) {
  const [drag,setDrag]=useState(false);
  const depth=useRef(0);
  return <section className={'card import-card'+(compact?' compact-import':'')}><div className="card-head"><h2><FolderOpen/>导入发票</h2><button className="text-btn" disabled={busy} onClick={sample}><Sparkles size={15}/>试用示例</button></div>
    <div className={'drop-area'+(drag?' drag-active':'')} onDragEnter={e=>{e.preventDefault();if(e.dataTransfer.types.includes('Files')){depth.current++;setDrag(true);}}} onDragLeave={()=>{if(--depth.current<=0){depth.current=0;setDrag(false);}}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();depth.current=0;setDrag(false);if(!busy&&e.dataTransfer.files.length)add(e.dataTransfer.files);}}>
      <div className="upload-art" aria-hidden="true"><FileText size={39} strokeWidth={1.3}/><i><Plus size={10} strokeWidth={3}/></i></div>
      <h3>{drag?'松开即可导入':'拖拽发票文件到这里'}</h3><p>支持 PDF、JPG、PNG、WebP，可多选</p>
      <button className="primary choose-btn" disabled={busy} onClick={choose}><Upload size={16}/>选择文件</button>
    </div></section>;
}

function Queue({ files, pages, move, remove, clear, sort, busy, rotate }) {
  return <section className="card queue"><div className="card-head"><h2><Files/>文件队列<span className="count-chip">{files.length}</span></h2>{files.length>0 && <div className="head-tools"><button className="subtle" onClick={sort} disabled={busy} title="按文件名升序排列"><ArrowDownWideNarrow size={14}/>按名称</button><button className="subtle" disabled={busy} onClick={clear}><Trash2 size={14}/>清空</button></div>}</div>
    {!files.length ? <div className="queue-empty"><Files size={23}/><div><b>队列还是空的</b><p>导入文件或载入示例，开始排版。</p></div></div> : <><ul>{files.map((f,i)=><li key={f.id} draggable={!busy} onDragStart={e=>e.dataTransfer.setData('text/piaoxu',f.id)} onDragOver={e=>e.preventDefault()} onDrop={e=>{const id=e.dataTransfer.getData('text/piaoxu');if(id&&!busy){e.preventDefault();move(id,i);}}}><GripVertical className="handle" size={15}/><span className={'file-symbol '+(f.format==='PDF'?'':'image')}>{f.format==='PDF'?<FileText size={20}/>:<FileImage size={20}/>}</span><div className="file-info"><strong title={f.name}>{f.name}</strong><small>{f.format} · {f.pages.length} 页{f.turn ? ' · 已旋转 '+f.turn+'°' : ''} · {f.file.size>1048576?(f.file.size/1048576).toFixed(1)+' MB':Math.ceil(f.file.size/1024)+' KB'}</small></div>
      <div className="row-tools">{rotate && <button title={'顺时针旋转 90°（当前 '+(f.turn||0)+'°）'} aria-label={'旋转 '+f.name} disabled={busy} onClick={()=>rotate(f.id)}><RotateCw/></button>}<button aria-label={'上移 '+f.name} disabled={busy||!i} onClick={()=>move(f.id,i-1)}><ChevronUp/></button><button aria-label={'下移 '+f.name} disabled={busy||i===files.length-1} onClick={()=>move(f.id,i+1)}><ChevronDown/></button><button aria-label={'移除 '+f.name} disabled={busy} onClick={()=>remove([f.id])}><X/></button></div></li>)}</ul><div className="queue-foot">共 {files.length} 个文件 · {pages} 页原稿<span>可拖动调整顺序</span></div></>}
  </section>;
}

function App(){
  const [tool,setTool]=useState(initialTool), [page,setPage]=useState(0);
  const [state, dispatch] = useReducer(arrange, undefined, () => initialArrangement(loadPreferences()));
  const { files, options, plan } = state;
  const [scope, setScope] = useState('all');
  const setFiles = (update, reorder = false) => dispatch({ type: 'files', update, reorder });
  const [modal,setModal]=useState(''),[editId,setEditId]=useState(null),[mobile,setMobile]=useState(false),[busy,setBusy]=useState(''),[toast,setToast]=useState(''),[errors,setErrors]=useState([]);
  const lock=useRef(false),timer=useRef(),input=useRef();
  const current = tools[tool];
  const [range, setRange] = useState({ mode: 'all', text: '' });
  const sheets = useMemo(() => materialize(plan, files), [plan, files]);
  const shownPage = Math.min(page, Math.max(0, sheets.length - 1));
  const selected = useMemo(() => outputPages(range.mode, range.text, shownPage, sheets.length), [range, shownPage, sheets.length]);
  const outputIssues = useMemo(() => inspectSheets(selected.indexes.map(i => sheets[i]), selected.indexes.map(i => i + 1)), [sheets, selected]);
  const mixedSize = new Set(selected.indexes.map(i => sheets[i].options.paper + sheets[i].options.orientation)).size > 1;
  const outputOptions = selected.indexes.length ? sheets[selected.indexes[0]].options : options;
  const currentSheet = sheets[shownPage];
  const proof = useSheetProof(tool === 'print' ? currentSheet : null);
  const editingPage = scope === 'page' && !!currentSheet;
  function apply(patch) {
    dispatch({ type: 'settings', patch, sheetId: editingPage ? currentSheet.id : null });
  }
  // Clamp the cursor permanently after removing pages, including when new files are added later.
  useEffect(() => { if (page !== shownPage) setPage(shownPage); }, [page, shownPage]);
  function go(t){location.hash=t;setTool(t);setMobile(false);window.scrollTo({top:0});}
  useEffect(()=>{const handler=()=>{setTool(initialTool());setMobile(false);};window.addEventListener('hashchange',handler);return ()=>window.removeEventListener('hashchange',handler);},[]);
  function notify(msg){clearTimeout(timer.current);setToast(msg);timer.current=setTimeout(()=>setToast(''),4500);}
  async function run(fn,success){
    if(lock.current)return; lock.current=true;setBusy('正在处理…');
    try{await fn();if(success)notify(success);}
    catch(err){setErrors(prev=>[...prev,messageOf(err)]);}
    finally{lock.current=false;setBusy('');}
  }
  async function importAll(list){
    const additions=[], warnings=[];
    for(const [i,file] of Array.from(list).entries()){
      setBusy('正在读取文件 '+(i+1)+' / '+list.length);
      try{additions.push(await importDocument(file));}catch(err){warnings.push(file.name+' · '+messageOf(err));}
    }
    setFiles(prev=>[...prev,...additions]);setErrors(warnings);
    if(additions.length)notify('已导入 '+additions.length+' 个文件');
  }
  function loadSample(){return run(async()=>{
    const list=await Promise.all(sampleNames.map(async(name,i)=>{
      const r=await fetch('/examples/sample-'+(i+1)+'.pdf');if(!r.ok)throw Error('示例读取失败，请重试');
      return new File([await r.blob()],name+'（示例）.pdf',{type:'application/pdf'});
    })); await importAll(list);
  });}
  function move(id,to){setFiles(prev=>{const arr=[...prev],from=arr.findIndex(x=>x.id===id);if(from<0||to<0||to>=arr.length)return prev;arr.splice(to,0,arr.splice(from,1)[0]);return arr;}, true);}
  function remove(ids){setFiles(prev=>prev.filter(d=>!ids.includes(d.id)));}
  function edit(id){setEditId(id);setModal('edit');}
  const fileToEdit=files.find(d=>d.id===editId);
  function output(kind, indexes = selected.indexes) {
    if (!indexes.length) return;
    run(async () => {
      const chosen = indexes.map(index => sheets[index]);
      const pdf = await mergePDF(chosen, {
        pageNumbers: indexes.map(index => index + 1),
        onProgress: (i, n) => setBusy('正在合并 ' + i + ' / ' + n + ' 页原稿'),
      });
      if (kind === 'print') {
        setBusy('正在准备打印稿…');
        await preparePrint(pdf);
      } else {
        const suffix = indexes.length === 1 ? '-第' + (indexes[0] + 1) + '页' : '';
        download(pdf, '票序-合并打印' + suffix + '.pdf');
      }
    }, kind === 'print' ? '已打开打印对话框' : '已导出 ' + indexes.length + ' 页 PDF');
  }
  function rotate(id) {
    setFiles(prev => prev.map(file => file.id === id ? { ...file, turn: ((file.turn || 0) + 90) % 360 } : file));
    const first = sheets.findIndex(sheet => sheet.items.some(slot => slot?.doc.id === id));
    if (first >= 0 && !currentSheet?.items.some(slot => slot?.doc.id === id)) setPage(first);
  }
  const importBox=<ImportBox compact={tool==='print' && files.length>0} busy={!!busy} choose={()=>input.current?.click()} sample={loadSample} add={list=>run(()=>importAll(list))}/>;
  const originalPages = files.reduce((n, file) => n + file.pages.length, 0);
  const queue=<Queue files={files} pages={originalPages} rotate={tool==='print' ? rotate : undefined} move={move} remove={remove} clear={()=>setModal('clear')} busy={!!busy} sort={()=>setFiles(prev=>[...prev].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true})), true)}/>;
  const previewProps = { sheets, options: currentSheet?.options || options, proof, onEdit: () => setModal('layout'), page: shownPage, setPage, onExpand: () => setModal('preview'), outputCurrent: kind => output(kind, [shownPage]), busy };
  return <div className="app-shell">
    {mobile && <button className="scrim" aria-label="关闭导航" onClick={()=>setMobile(false)}/>}
    <aside className={'sidebar'+(mobile?' open':'')}><div className="brand"><img src="/favicon.svg" alt=""/><div><strong>票序</strong><small>Paperdesk</small></div></div>
      <div className="nav-label">工作台</div><nav aria-label="工具导航">{Object.entries(tools).map(([key,t])=><a key={key} href={'#'+key} className={key===tool?'active':''} aria-current={tool===key?'page':undefined} onClick={e=>{e.preventDefault();go(key);}}><t.icon size={19}/>{t.name}{key===tool && <span/>}</a>)}</nav>
      <div className="side-bottom"><button onClick={()=>{setMobile(false);setModal('help');}}><BookOpen size={18}/>使用指南</button><div className="brand-foot"><span className="privacy-icon"><ShieldCheck size={18}/></span><div><b>本地工作区</b><small>文件仅在本设备处理</small></div></div></div>
    </aside>
    <div className="main-shell"><header className="topbar"><div className="crumb"><button className="mobile-menu icon-btn" aria-label="打开导航" onClick={()=>setMobile(true)}><Menu size={21}/></button><LayoutGrid size={16}/><span>发票工具箱</span><ChevronRight size={14}/><b>{current.name}</b></div><button onClick={()=>setModal('help')} className="help-btn"><HelpCircle size={16}/>使用帮助</button></header>
    <main><section className="hero"><div className="hero-copy"><span className="eyebrow"><i/>{current.en}</span><h1>{current.title}</h1><p>{current.desc}</p></div><div className="hero-art"><div className="hero-orbit"/><img src="/printer.webp" alt=""/></div></section>
    <input ref={input} className="hidden" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={e=>{const list=Array.from(e.target.files);e.target.value='';if(list.length)run(()=>importAll(list));}}/>
    {busy && <div className="progress" role="status"><LoaderCircle className="spin" size={17}/>{busy}</div>}
    {!!errors.length && <div className="errors" role="alert"><div><b>部分操作未完成</b>{errors.map((m,i)=><p key={i}>{m}</p>)}</div><button className="icon-btn" onClick={()=>setErrors([])} aria-label="关闭提示"><X size={16}/></button></div>}
    {tool==='print' ? <div className="workspace print-workspace">
      <div className="left-stack">{importBox}<Preview {...previewProps}/></div>
      <div className="right-stack"><PrintSettings options={editingPage ? currentSheet.options : options} {...{apply, scope, setScope, mixedSize, outputOptions, outputIssues}} current={shownPage} total={sheets.length} range={range} setRange={setRange} selected={selected} busy={!!busy} output={output} notify={notify}/>{queue}</div>
    </div> :
    <div className="aux-stack">{importBox}{tool==='dedupe'&&<Duplicates files={files} remove={remove} notify={notify}/>}
    {tool==='rename'&&<Rename files={files} busy={busy} run={run} onEdit={edit}/>}
    {tool==='ledger'&&<Ledger files={files} edit={edit} busy={busy} run={run}/>}
    {queue}</div>}
    </main></div>
    {modal==='preview'&&<Modal title="排版预览" close={()=>setModal('')} wide><Preview {...previewProps} large/></Modal>}
    {modal==='layout'&&currentSheet&&<Modal title="编辑排版" close={()=>setModal('')} wide>
      <LayoutEditor sheets={sheets} options={options} page={shownPage} dispatch={dispatch} canUndo={!!state.undo}/>
    </Modal>}
    {modal==='clear'&&<Modal title="清空文件队列？" close={()=>setModal('')}><p>将从本次工作区移除全部 {files.length} 个文件和补录的信息。</p><div className="modal-actions"><button className="secondary" onClick={()=>setModal('')}>取消</button><button className="primary" onClick={()=>{setFiles(()=>[]);setPage(0);setScope('all');setModal('');notify('队列已清空');}}>清空队列</button></div></Modal>}
    {modal==='edit'&&fileToEdit&&<Modal title="编辑发票信息" close={()=>setModal('')}><EditForm file={fileToEdit} save={meta=>{setFiles(prev=>prev.map(f=>f.id===editId?{...f,meta}:f));setModal('');notify('已更新发票信息');}}/></Modal>}
    {modal==='help'&&<Modal title="使用指南" close={()=>setModal('')}><div className="help-content"><h3><Upload/>导入和排序</h3><p>选择或拖入 PDF、JPG、PNG、WebP 文件。多页 PDF 会逐页排版，文件可以拖动，也可用上下按钮排序。</p><h3><Printer/>合并打印</h3><p>选择纸型、方向、每页张数与边距，可在文件队列中旋转票面。选择“仅本页”可单独修改当前页。打开“编辑排版”可在同页或跨页交换票位、移动到空位，或自由拖动票面。输出范围按排版后的页码计算，打印时请选择相同纸型和实际大小。</p><h3><ShieldCheck/>文件与台账</h3><p>四个工具共享本次导入的文件。文件和补录信息保留在当前标签页，刷新或关闭前请下载所需结果。</p></div></Modal>}
    {toast&&<div className="toast" role="status"><CircleCheck size={17}/>{toast}</div>}
  </div>;
}
createRoot(document.getElementById('root')).render(<App/>);
