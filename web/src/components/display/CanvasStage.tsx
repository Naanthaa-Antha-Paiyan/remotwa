import { useEffect, useRef, useState } from 'react';
import { useScene } from '../../display/sceneStore';
import { canResize, moveWidget, resizeWidget, snap, widgetBounds, type Rect } from '../../display/model';
import type { Widget } from '../../display/scene';
import type { Preview } from './usePreview';

interface Props { preview: Preview; zoom: number; grid: boolean; snapOn: boolean }
const GRID = 4;
type Drag = { kind: 'move'; sx: number; sy: number; orig: Widget[]; sel: number[]; firstB: Rect } | { kind: 'resize'; sx: number; sy: number; idx: number; ow: number; oh: number };

export function CanvasStage({ preview, zoom, grid, snapOn }: Props) {
  const scene = useScene((s) => s.scene);
  const page = useScene((s) => s.page);
  const selection = useScene((s) => s.selection);
  const st = useScene;
  const cv = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useRef<Drag | null>(null);
  const widgets = scene.pages[page]?.widgets ?? [];

  const text = (i: number) => { const o = preview.ops[i]; return o && o.op === 'text' ? o.text : undefined; };
  const bounds = (i: number) => widgetBounds(widgets[i], text(i));

  useEffect(() => {                                    // paint the 1-bit picture: lit pixels bright on a dark screen
    const c = cv.current; if (!c) return;
    const g = c.getContext('2d')!; const img = g.createImageData(128, 64);
    for (let i = 0; i < preview.pixels.length; i++) {
      const lit = preview.pixels[i]; img.data[i * 4] = lit ? 190 : 8; img.data[i * 4 + 1] = lit ? 235 : 12; img.data[i * 4 + 2] = lit ? 255 : 18; img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, [preview.pixels]);

  const toLogical = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: Math.floor(((e.clientX - r.left) / r.width) * 128), y: Math.floor(((e.clientY - r.top) / r.height) * 64) };
  };
  const hit = (x: number, y: number): number => {
    for (let i = widgets.length - 1; i >= 0; i--) {
      if (!preview.ops[i]) continue;                    // hidden widgets can only be picked from the layer list
      const b = bounds(i); if (x >= b.x - 1 && x < b.x + b.w + 1 && y >= b.y - 1 && y < b.y + b.h + 1) return i;
    }
    return -1;
  };
  const handleHit = (x: number, y: number): boolean => {
    if (selection.length !== 1) return false; const w = widgets[selection[0]]; if (!w || !canResize(w)) return false;
    const b = bounds(selection[0]); const tol = Math.ceil(7 / zoom) + 1;
    return Math.abs(x - (b.x + b.w)) <= tol && Math.abs(y - (b.y + b.h)) <= tol;
  };

  const down = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).focus();
    const { x, y } = toLogical(e);
    if (handleHit(x, y)) {
      const w = widgets[selection[0]]; const b = bounds(selection[0]);
      st.getState().beginGesture(); drag.current = { kind: 'resize', sx: x, sy: y, idx: selection[0], ow: w.t === 'line' ? b.w : (w as { w: number }).w, oh: w.t === 'line' ? b.h : (w as { h: number }).h };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); return;
    }
    const i = hit(x, y);
    if (i < 0) { if (!e.shiftKey) st.getState().select([]); return; }
    let sel = selection;
    if (e.shiftKey) { sel = selection.includes(i) ? selection.filter((k) => k !== i) : [...selection, i]; st.getState().select(sel); }
    else if (!selection.includes(i)) { sel = [i]; st.getState().select(sel); }
    if (!sel.includes(i)) return;
    st.getState().beginGesture();
    drag.current = { kind: 'move', sx: x, sy: y, orig: sel.map((k) => structuredClone(widgets[k])), sel, firstB: bounds(sel[0]) };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const { x, y } = toLogical(e); const d = drag.current;
    if (!d) { setHover(hit(x, y) >= 0 ? hit(x, y) : null); return; }
    if (d.kind === 'move') {
      let dx = x - d.sx, dy = y - d.sy;
      if (snapOn) { dx = snap(d.firstB.x + dx, GRID, true) - d.firstB.x; dy = snap(d.firstB.y + dy, GRID, true) - d.firstB.y; }
      st.getState().mutateLive((s) => { d.sel.forEach((k, n) => { const w = s.pages[page].widgets[k]; Object.assign(w, structuredClone(d.orig[n])); moveWidget(w, dx, dy); }); });
    } else {
      st.getState().mutateLive((s) => { const w = s.pages[page].widgets[d.idx]; resizeWidget(w, snap(d.ow + (x - d.sx), GRID, snapOn), snap(d.oh + (y - d.sy), GRID, snapOn)); });
    }
  };
  const up = () => { if (drag.current) { drag.current = null; st.getState().endGesture(); } };

  const key = (e: React.KeyboardEvent) => {
    const s = st.getState(); const mod = e.ctrlKey || e.metaKey;
    const step = e.shiftKey ? 8 : 1;
    if (e.key === 'ArrowLeft') s.nudge(-step, 0); else if (e.key === 'ArrowRight') s.nudge(step, 0); else if (e.key === 'ArrowUp') s.nudge(0, -step); else if (e.key === 'ArrowDown') s.nudge(0, step);
    else if (e.key === 'Delete' || e.key === 'Backspace') s.deleteSelected();
    else if (mod && e.key.toLowerCase() === 'z') { if (e.shiftKey) s.redo(); else s.undo(); }
    else if (mod && e.key.toLowerCase() === 'y') s.redo();
    else if (mod && e.key.toLowerCase() === 'd') s.duplicateSelected();
    else if (mod && e.key.toLowerCase() === 'c') s.copySelected();
    else if (mod && e.key.toLowerCase() === 'v') s.paste();
    else if (mod && e.key.toLowerCase() === 'a') s.select(widgets.map((_, i) => i));
    else if (e.key === 'Escape') s.select([]);
    else return;
    e.preventDefault();
  };

  const box = (b: Rect, cls: string, k: string | number) => <div key={k} className={cls} style={{ left: b.x * zoom, top: b.y * zoom, width: b.w * zoom, height: b.h * zoom }} />;
  const single = selection.length === 1 ? selection[0] : -1;
  return (
    <div className="stage-wrap">
      <div className="stage" tabIndex={0} role="application" aria-label="Screen editor. Arrow keys move the selected item by 1 pixel, Shift by 8."
        style={{ width: 128 * zoom, height: 64 * zoom }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(null)} onKeyDown={key}>
        <canvas ref={cv} width={128} height={64} style={{ width: 128 * zoom, height: 64 * zoom }} />
        {grid && <div className="stage-grid" style={{ backgroundSize: `${zoom}px ${zoom}px` }} />}
        {hover !== null && !selection.includes(hover) && widgets[hover] && box(bounds(hover), 'bbox hover', 'h')}
        {selection.filter((i) => widgets[i] && preview.ops[i]).map((i) => box(bounds(i), 'bbox sel', i))}
        {single >= 0 && widgets[single] && canResize(widgets[single]) && preview.ops[single] && (() => { const b = bounds(single); return <div className="handle" style={{ left: (b.x + b.w) * zoom - 7, top: (b.y + b.h) * zoom - 7 }} />; })()}
      </div>
      <div className="small muted stage-note">128×64 screen, shown at {zoom}×. This preview is approximate (letter shapes differ a little); use “Capture device screen” to see the real thing.</div>
    </div>
  );
}
