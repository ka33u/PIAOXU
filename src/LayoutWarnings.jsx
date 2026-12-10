import React from 'react';
import './layout-safety.css';

export function LayoutWarnings({ issues, title = '排版风险' }) {
  if (!issues.length) return null;
  return <div className="layout-safety-warning" role="status" aria-live="polite">
    <strong>{title}（{issues.length} 项）</strong>
    <ul>{issues.slice(0, 8).map((issue, i) => <li key={i}>{issue.message}</li>)}</ul>
    {issues.length > 8 && <details><summary>其余 {issues.length - 8} 项</summary>
      <ul>{issues.slice(8).map((issue, i) => <li key={i}>{issue.message}</li>)}</ul></details>}
    <p>可继续拖动或撤销；请消除重叠、越界及裁切线冲突后再输出。</p>
  </div>;
}
