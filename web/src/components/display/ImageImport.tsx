import { useEffect, useRef, useState } from 'react';
import { bitmapToBase64, fitSize, rgbaToBitmap } from '../../display/bitmap';
import { useScene } from '../../display/sceneStore';
import type { Widget } from '../../display/scene';

/** Turns a picture into a 1-bit image widget (threshold or dither), sized to fit the screen. The result counts towards the 2 KB budget. */
export function ImageImport({ file, replace, onDone }: { file: File; replace: boolean; onDone: () => void }) {
  const [rgba, setRgba] = useState<{ data: Uint8ClampedArray; w: number; h: number } | null>(null);
  const [threshold, setThreshold] = useState(128); const [dither, setDither] = useState(false); const [invert, setInvert] = useState(false);
  const [maxW, setMaxW] = useState(64); const [err, setErr] = useState<string | null>(null);
  const cv = useRef<HTMLCanvasElement>(null); const src = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => { src.current = img; setMaxW(Math.min(64, img.naturalWidth)); URL.revokeObjectURL(url); };
    img.onerror = () => { setErr('This file could not be read as a picture.'); URL.revokeObjectURL(url); };
    img.src = url; return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    const img = src.current; if (!img) return;
    const { w, h } = fitSize(img.naturalWidth, img.naturalHeight, maxW, 64);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, w, h); setRgba({ data: g.getImageData(0, 0, w, h).data, w, h });
  }, [maxW, src.current]);   // eslint-disable-line react-hooks/exhaustive-deps

  const bm = rgba ? rgbaToBitmap(rgba.data, rgba.w, rgba.h, { threshold, dither, invert }) : null;
  useEffect(() => {
    const c = cv.current; if (!c || !bm) return; c.width = bm.w; c.height = bm.h; const g = c.getContext('2d')!; const im = g.createImageData(bm.w, bm.h);
    for (let i = 0; i < bm.bits.length; i++) { const v = bm.bits[i] ? 255 : 0; im.data.set([v, v, v, 255], i * 4); } g.putImageData(im, 0, 0);
  }, [bm]);

  const add = () => {
    if (!bm) return;
    const data = bitmapToBase64(bm); const s = useScene.getState();
    if (replace && s.selection.length === 1) s.commit((sc) => { const t = sc.pages[s.page].widgets[s.selection[0]]; if (t.t === 'bitmap') { t.w = bm.w; t.h = bm.h; t.data = data; } });
    else s.addWidgetData({ t: 'bitmap', x: Math.max(0, Math.floor((128 - bm.w) / 2)), y: Math.max(0, Math.floor((64 - bm.h) / 2)), w: bm.w, h: bm.h, data } as Widget);
    onDone();
  };
  return (
    <div className="card imgimp">
      <h3>Add an image</h3>
      {err ? <p className="danger-text small">{err}</p> : (
        <>
          <div className="row">
            <label>Brightness cut-off <input type="range" min={20} max={235} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} /></label>
            <label><input type="checkbox" checked={dither} onChange={(e) => setDither(e.target.checked)} /> Dither (photos)</label>
            <label><input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} /> Invert</label>
            <label>Max width <select value={maxW} onChange={(e) => setMaxW(Number(e.target.value))}>{[16, 32, 48, 64, 96, 128].map((n) => <option key={n} value={n}>{n} px</option>)}</select></label>
          </div>
          <canvas ref={cv} className="imgprev" style={{ width: (bm?.w ?? 1) * 3, height: (bm?.h ?? 1) * 3 }} />
          <p className="small muted">{bm ? `${bm.w}×${bm.h} px, about ${Math.ceil(bm.w / 8) * bm.h} bytes of the 2048-byte budget.` : 'Loading…'} Dark parts of the picture become lit pixels.</p>
        </>
      )}
      <div className="row"><button className="btn primary" disabled={!bm} onClick={add}>{replace ? 'Replace' : 'Add to this page'}</button><button className="btn" onClick={onDone}>Cancel</button></div>
    </div>
  );
}
