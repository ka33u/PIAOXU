import React, { useMemo, useState } from 'react';
import { CopyCheck, FilePenLine, Sheet as SheetIcon, Download, CircleCheck, Save, FileText, Pencil } from 'lucide-react';
import { fields, download } from './documents';

function duplicateGroups(files) {
  const parents = files.map((_,i)=>i), byHash = new Map(), byNumber = new Map();
  function root(i) { while (parents[i]!==i) i=parents[i]; return i; }
  files.forEach((file,i) => {
    for (const [map,key] of [[byHash,file.hash],[byNumber,file.pages.length===1 && file.meta.number]]) {
      if (!key) continue;
      if (map.has(key)) parents[root(i)]=root(map.get(key));
      else map.set(key,i);
    }
  });
  const groups = new Map();
  files.forEach((file,i)=>{ const key=root(i); if(!groups.has(key))groups.set(key,[]); groups.get(key).push(file); });
  return [...groups.values()].filter(group=>group.length>1);
}

export function Duplicates({ files, remove, notify }) {
  const groups=useMemo(()=>duplicateGroups(files),[files]);
  const ids=groups.flatMap(g=>g.slice(1).map(f=>f.id));
  return <section className="card tool-card"><div className="card-head"><h2><CopyCheck/>查重结果</h2><span className="counter">{groups.length} 组</span></div>
    <p className="hint">对比文件内容和已填写的单页发票号码。移除重复项时，每组保留队列中的第一份。</p>
    {groups.map(g=><div className="duplicate-group" key={g[0].id}>{g.map((f,i)=><div key={f.id}><FileText size={16}/><span>{f.name}</span><small>{i?'重复项':'保留'}</small></div>)}</div>)}
    {!groups.length && <div className="tool-empty"><CircleCheck/>{files.length?'当前队列未发现重复项':'导入文件后自动比对'}</div>}
    <button className="primary" disabled={!ids.length} onClick={()=>{remove(ids); notify('已从队列移除 '+ids.length+' 个重复文件');}}>移除重复项{ids.length?'（'+ids.length+'）':''}</button>
  </section>;
}

const patterns = {
  '日期_销售方_金额':'date,seller,amount', '号码_金额':'number,amount','序号_原文件名':'index,name',
};
function archiveNames(files, pattern) {
  const used = new Set();
  return files.map((doc,index)=>{
    const ext = doc.name.match(/\.[a-z\d]+$/i)?.[0] || '.'+doc.format.toLowerCase();
    const values={...doc.meta, index:String(index+1).padStart(3,'0'), name:doc.name.replace(/\.[^.]+$/,'')};
    const stem=patterns[pattern].split(',').map(k=>values[k] || '待补录').join('_').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/^[. ]+|[. ]+$/g,'').slice(0,135) || '发票';
    let name=stem+ext, i=2;
    while (used.has(name.toLowerCase())) {
      name = stem + ' (' + i + ')' + ext;
      i += 1;
    }
    used.add(name.toLowerCase()); return name;
  });
}

export function Rename({ files, busy, run, onEdit }) {
  const [pattern,setPattern]=useState('序号_原文件名');
  const names=archiveNames(files,pattern);
  async function save() {
    const { zipSync }=await import('fflate');
    const items=Object.create(null);
    for(const [i,doc] of files.entries())items[names[i]]=new Uint8Array(await doc.file.arrayBuffer());
    download(new Blob([zipSync(items,{level:0})],{type:'application/zip'}),'票序-重命名发票.zip');
  }
  return <section className="card tool-card"><div className="card-head"><h2><FilePenLine/>命名规则</h2></div>
    <label className="field">文件名格式<select value={pattern} onChange={e=>setPattern(e.target.value)}>{Object.keys(patterns).map(p=><option key={p}>{p}</option>)}</select></label>
    <p className="hint">可在发票台账中补录字段。同名文件自动追加序号。</p>
    {files.length>0 && <div className="table-scroll"><table><thead><tr><th>原文件名</th><th>新文件名</th><th>字段</th></tr></thead><tbody>{files.map((f,i)=><tr key={f.id}><td>{f.name}</td><td>{names[i]}</td><td><button className="icon-btn" aria-label={'编辑 '+f.name} onClick={()=>onEdit(f.id)}><Pencil size={15}/></button></td></tr>)}</tbody></table></div>}
    <button className="primary" disabled={!files.length||busy} onClick={()=>run(save,'已生成重命名文件包')}><Download size={17}/>下载 ZIP</button>
  </section>;
}

export function Ledger({ files, edit, busy, run }) {
  async function save() {
    const XLSX=await import('xlsx');
    const rows=[['原文件名','文件页数',...Object.values(fields)], ...files.map(d=>[d.name,d.pages.length,d.meta.number,d.meta.date,d.meta.amount===''?'':Number(d.meta.amount),d.meta.seller])];
    const ws=XLSX.utils.aoa_to_sheet(rows); ws['!cols']=[{wch:32},{wch:10},{wch:24},{wch:15},{wch:14},{wch:30}];
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,'发票台账');
    download(new Blob([XLSX.write(wb,{type:'array',bookType:'xlsx'})]),'票序-发票台账.xlsx');
  }
  return <section className="card tool-card"><div className="card-head"><h2><SheetIcon/>发票台账</h2><span className="counter">{files.length} 条</span></div><p className="hint">每个文件对应一行。单页文字 PDF 自动提取可识别字段，图片、扫描件及多页文件可手动补录。</p>
    {files.length>0 ? <div className="table-scroll"><table><thead><tr><th>文件名</th><th>发票号码</th><th>日期</th><th>价税合计</th><th>销售方</th><th>编辑</th></tr></thead><tbody>{files.map(d=><tr key={d.id}><td>{d.name}</td>{Object.keys(fields).map(k=><td key={k}>{d.meta[k]||'—'}</td>)}<td><button className="icon-btn" onClick={()=>edit(d.id)} aria-label={'编辑 '+d.name}><Pencil size={15}/></button></td></tr>)}</tbody></table></div>:<div className="tool-empty"><SheetIcon/>导入文件后即可核对发票信息</div>}
    <button className="primary" disabled={!files.length||busy} onClick={()=>run(save,'已生成 Excel 台账')}><Download size={17}/>导出 Excel</button>
  </section>;
}

export function EditForm({ file, save }) {
  const [values,setValues]=useState(file.meta);
  return <form className="edit-form" onSubmit={e=>{e.preventDefault();save(values);}}><p className="hint">{file.name}</p>
    {Object.entries(fields).map(([key,label])=><label className="field" key={key}>{label}<input value={values[key]} onChange={e=>setValues({...values,[key]:e.target.value})} type={key==='date'?'date':key==='amount'?'number':'text'} step={key==='amount'?'0.01':undefined} placeholder="待补录"/></label>)}
    <button className="primary"><Save size={16}/>保存字段</button></form>;
}
