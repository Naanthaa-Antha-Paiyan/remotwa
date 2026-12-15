import { useState } from 'react';
import { useScene } from '../../display/sceneStore';
import type { Preview } from './usePreview';

export function PagesPanel({ preview }: { preview: Preview }) {
  const scene = useScene((s) => s.scene); const page = useScene((s) => s.page); const st = useScene;
  const [dragFrom, setDragFrom] = useState<number | null>(null); const [over, setOver] = useState<number | null>(null);
  return (
    <div className="card pages">
      <h3>Pages</h3>
      <p className="small muted">The board shows the first page, top to bottom, whose condition is true. Drag to change the order.</p>
      <ol>
        {scene.pages.map((p, i) => (
          <li key={i} draggable className={`page${i === page ? ' sel' : ''}${over === i && dragFrom !== null ? ' over' : ''}`}
            onDragStart={() => setDragFrom(i)} onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDragEnd={() => { setDragFrom(null); setOver(null); }}
            onDrop={() => { if (dragFrom !== null) st.getState().movePage(dragFrom, i); setDragFrom(null); setOver(null); }}>
            <button className="page-main" onClick={() => st.getState().selectPage(i)} aria-current={i === page}>
              <span className="muted small">{i + 1}</span> <b>{p.id}</b>
              {preview.active === i && <span className="badge" title="With the sample values below, this is the page the board shows">showing now</span>}
            </button>
            <span className="page-move">
              <button className="btn ghost" aria-label={`move ${p.id} up`} disabled={i === 0} onClick={() => st.getState().movePage(i, i - 1)}>↑</button>
              <button className="btn ghost" aria-label={`move ${p.id} down`} disabled={i === scene.pages.length - 1} onClick={() => st.getState().movePage(i, i + 1)}>↓</button>
            </span>
          </li>
        ))}
      </ol>
      <button className="btn" disabled={scene.pages.length >= 8} onClick={() => st.getState().addPage()}>+ Add page</button>
      {scene.pages.length >= 8 && <span className="small muted"> (8 is the maximum)</span>}
    </div>
  );
}

export function LayerList({ preview }: { preview: Preview }) {
  const scene = useScene((s) => s.scene); const page = useScene((s) => s.page); const selection = useScene((s) => s.selection);
  const widgets = scene.pages[page]?.widgets ?? [];
  const name = (i: number) => { const w = widgets[i]; const o = preview.ops[i]; return w.t === 'text' ? `Text “${(o && o.op === 'text' ? o.text : w.text).slice(0, 18)}”` : w.t === 'icon' ? `Icon ${w.name}` : ({ bar: 'Bar', rect: 'Box', line: 'Line', bitmap: 'Drawing' } as Record<string, string>)[w.t]; };
  return (
    <div className="layers">
      <div className="small muted">Items on this page ({widgets.length} of 24)</div>
      {widgets.length === 0 && <div className="small muted">Nothing here yet. Use the “Add” buttons above.</div>}
      {widgets.map((_, i) => (
        <button key={i} className={`layer${selection.includes(i) ? ' sel' : ''}${preview.ops[i] ? '' : ' dim'}`}
          onClick={(e) => useScene.getState().select([i], e.shiftKey)}>{name(i)}{!preview.ops[i] && <span className="small muted"> · hidden with these sample values</span>}</button>
      ))}
      {preview.warnings.map((w, k) => <div key={k} className="small warn-text">⚠ {w.message}</div>)}
    </div>
  );
}
