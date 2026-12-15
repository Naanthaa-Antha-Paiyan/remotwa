import { useState } from 'react';
import { useScene } from '../../display/sceneStore';
import { CMP_OPS, formatCondition, parseCondition, partsToTemplate, textParts, tidyParts, varLabel, varType, type Cond, type TextPart } from '../../display/model';
import { FONTS, ICON_NAMES, VARS, LIMITS } from '../../display/ops';
import { ICON_ART } from '../../display/icons';
import { bitmapFromBase64, bitmapToBase64, type Bitmap } from '../../display/bitmap';
import type { Widget } from '../../display/scene';
import type { Preview } from './usePreview';
import type { Align } from '../../display/model';

const VAR_OPTIONS = VARS.map((v) => v.name);
const VarSelect = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
  <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>{VAR_OPTIONS.map((n) => <option key={n} value={n}>{varLabel(n)}</option>)}</select>
);

/** "Show when" builder: variable, operator, value, with an "Edit as expression" escape hatch. */
export function ConditionEditor({ value, onChange, label, error }: { value: string | undefined; onChange: (src: string) => void; label: string; error?: string }) {
  const cond = parseCondition(value);
  const [forceExpr, setForceExpr] = useState(false);
  const expr = forceExpr || cond.kind === 'expr';
  const set = (c: Cond) => onChange(formatCondition(c));
  const kindOf = cond.kind === 'expr' ? 'expr' : cond.kind;
  return (
    <div className="cond">
      <div className="cond-row">
        <span className="lbl">{label}</span>
        {!expr && (
          <select aria-label="condition type" value={kindOf} onChange={(e) => {
            const k = e.target.value;
            set(k === 'always' ? { kind: 'always' } : k === 'flag' ? { kind: 'flag', v: 'ac.on', negate: false } : k === 'recent' ? { kind: 'recent', seconds: 3 } : { kind: 'cmp', v: 'battery.pct', op: '<=', value: 20 });
          }}>
            <option value="always">always</option><option value="flag">when something is on / true</option><option value="cmp">when a value compares…</option><option value="recent">for a few seconds after a button press</option>
          </select>
        )}
      </div>
      {!expr && cond.kind === 'flag' && (
        <div className="cond-row"><VarSelect label="variable" value={cond.v} onChange={(v) => set({ ...cond, v })} />
          <select aria-label="is or is not" value={cond.negate ? 'no' : 'yes'} onChange={(e) => set({ ...cond, negate: e.target.value === 'no' })}><option value="yes">is on / true</option><option value="no">is off / false</option></select></div>
      )}
      {!expr && cond.kind === 'cmp' && (
        <div className="cond-row"><VarSelect label="variable" value={cond.v} onChange={(v) => set({ ...cond, v, value: varType(v) === 'str' ? '' : 0 })} />
          <select aria-label="operator" value={cond.op} onChange={(e) => set({ ...cond, op: e.target.value as never })}>{CMP_OPS.map(([op, text]) => <option key={op} value={op}>{text}</option>)}</select>
          {varType(cond.v) === 'str' || typeof cond.value === 'string'
            ? <input type="text" aria-label="value" value={String(cond.value)} onChange={(e) => set({ ...cond, value: e.target.value })} />
            : <input type="number" aria-label="value" value={cond.value} onChange={(e) => set({ ...cond, value: Math.round(Number(e.target.value)) })} />}</div>
      )}
      {!expr && cond.kind === 'recent' && (
        <div className="cond-row">Show for <input type="number" aria-label="seconds" min={0.5} max={30} step={0.5} value={cond.seconds} onChange={(e) => set({ kind: 'recent', seconds: Math.max(0.5, Number(e.target.value) || 1) })} /> seconds after a button press</div>
      )}
      {expr && <div className="cond-row"><input type="text" aria-label="expression" className={error ? 'invalid wide' : 'wide'} spellCheck={false} value={value ?? ''} onChange={(e) => onChange(e.target.value)} /></div>}
      <label className="small muted"><input type="checkbox" checked={expr} onChange={(e) => { setForceExpr(e.target.checked); if (!e.target.checked && cond.kind === 'expr') onChange('1'); }} /> Edit as expression{expr && cond.kind === 'expr' ? ' (this condition is too complex for the builder)' : ''}</label>
      {error && <div className="small danger-text">{error}</div>}
    </div>
  );
}

/** Text with live values: literal text boxes and value chips, instead of raw {expression} syntax. */
export function TextEditor({ value, onChange, error }: { value: string; onChange: (t: string) => void; error?: string }) {
  const parts = textParts(value);
  if (!parts) return <div><input type="text" className="invalid wide" aria-label="text template" value={value} onChange={(e) => onChange(e.target.value)} /><div className="small danger-text">This text has a “{'{'}” or “{'}'}” that does not match. Fix it, or use {'{{'} and {'}}'} for a real brace.</div></div>;
  const shown: TextPart[] = parts.length ? parts : [{ lit: '' }];
  const setParts = (p: TextPart[]) => onChange(partsToTemplate(tidyParts(p)));
  const upd = (i: number, np: TextPart) => setParts(shown.map((p, k) => (k === i ? np : p)));
  const isVar = (e: string) => VAR_OPTIONS.includes(e);
  return (
    <div className="chips">
      {shown.map((p, i) => 'lit' in p
        ? <input key={i} type="text" aria-label="text" className="chip-lit" value={p.lit} size={Math.max(4, p.lit.length + 1)} onChange={(e) => (e.target.value === '' && shown.length > 1 ? setParts(shown.filter((_, k) => k !== i)) : upd(i, { lit: e.target.value }))} />
        : (
          <span key={i} className="chip">
            {isVar(p.expr)
              ? <select aria-label="live value" value={p.expr} onChange={(e) => upd(i, { expr: e.target.value })}>{VAR_OPTIONS.map((n) => <option key={n} value={n}>{varLabel(n)}</option>)}</select>
              : <input type="text" aria-label="expression" value={p.expr} spellCheck={false} size={Math.max(6, p.expr.length)} onChange={(e) => upd(i, { expr: e.target.value })} />}
            <button className="chip-x" aria-label="remove value" onClick={() => setParts(shown.filter((_, k) => k !== i))}>×</button>
          </span>
        ))}
      <span className="chip-add">
        <button className="btn ghost" onClick={() => setParts([...shown, { lit: ' ' }])}>+ text</button>
        <select aria-label="insert live value" value="" onChange={(e) => { if (e.target.value) setParts([...shown, { expr: e.target.value === '__expr' ? "fan.on ? 'on' : 'off'" : e.target.value }]); }}>
          <option value="">+ live value…</option>{VAR_OPTIONS.map((n) => <option key={n} value={n}>{varLabel(n)}</option>)}<option value="__expr">custom expression…</option>
        </select>
      </span>
      {error && <div className="small danger-text chips-err">{error}</div>}
    </div>
  );
}

/** Pixel-by-pixel drawing of a bitmap widget (up to 32 x 32; bigger images come from "Add image"). */
function PixelGrid({ w, onChange }: { w: Extract<Widget, { t: 'bitmap' }>; onChange: (b: Bitmap, gesture: 'start' | 'move' | 'end') => void }) {
  const bm = (() => { try { return bitmapFromBase64(w.data, w.w, w.h); } catch { return null; } })();
  const paint = useState<{ v: number } | null>(null);
  const [state, setState] = paint;
  if (!bm) return <div className="small danger-text">The image data is damaged. Use “Add image” to replace it.</div>;
  if (w.w > 32 || w.h > 32) return <div className="small muted">Images bigger than 32×32 can't be drawn by hand; replace it with a new image or make it smaller.</div>;
  const cell = Math.max(6, Math.floor(288 / Math.max(w.w, w.h)));
  const at = (e: React.PointerEvent): number => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const x = Math.floor((e.clientX - r.left) / cell), y = Math.floor((e.clientY - r.top) / cell); return x >= 0 && y >= 0 && x < w.w && y < w.h ? y * w.w + x : -1; };
  const set = (i: number, v: number, kind: 'start' | 'move' | 'end') => { if (i < 0 || bm.bits[i] === v) { if (kind !== 'move') onChange(bm, kind); return; } const n = { ...bm, bits: bm.bits.slice() }; n.bits[i] = v; onChange(n, kind); };
  return (
    <div className="pixgrid" style={{ width: w.w * cell, height: w.h * cell, gridTemplateColumns: `repeat(${w.w}, ${cell}px)` }}
      onPointerDown={(e) => { const i = at(e); if (i < 0) return; const v = bm.bits[i] ? 0 : 1; setState({ v }); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); set(i, v, 'start'); }}
      onPointerMove={(e) => { if (state) set(at(e), state.v, 'move'); }} onPointerUp={() => { if (state) { setState(null); onChange(bm, 'end'); } }}>
      {Array.from(bm.bits, (b, i) => <div key={i} className={b ? 'px on' : 'px'} style={{ width: cell, height: cell }} />)}
    </div>
  );
}

const num = (v: string) => Math.round(Number(v));
function Num({ label, value, min = 0, max = 255, onChange, error }: { label: string; value: number; min?: number; max?: number; onChange: (n: number) => void; error?: string }) {
  return <label className="num"><span>{label}</span><input type="number" min={min} max={max} value={value} className={error ? 'invalid' : ''} title={error} onChange={(e) => onChange(num(e.target.value))} /></label>;
}

export function Inspector({ preview, onAddImage }: { preview: Preview; onAddImage: () => void }) {
  const scene = useScene((s) => s.scene); const page = useScene((s) => s.page); const selection = useScene((s) => s.selection);
  const commit = useScene((s) => s.commit); const st = useScene;
  const pg = scene.pages[page]; if (!pg) return null;
  const prefix = (i: number) => `pages[${page}].widgets[${i}]`;
  const errs = (i: number, field: string) => preview.problems.find((p) => p.path === `${prefix(i)}.${field}`)?.message;
  const pageErr = (field: string) => preview.problems.find((p) => p.path === `pages[${page}].${field}`)?.message;
  const edit = (i: number, fn: (w: Widget) => void) => commit((s) => fn(s.pages[page].widgets[i]));

  if (selection.length === 0) {
    return (
      <div className="card inspector">
        <h3>Page “{pg.id}”</h3>
        <label className="num"><span>Page name</span><input type="text" maxLength={16} value={pg.id} className={pageErr('id') ? 'invalid' : ''} onChange={(e) => st.getState().renamePage(page, e.target.value)} /></label>
        {pageErr('id') && <div className="small danger-text">{pageErr('id')}</div>}
        <ConditionEditor label="Show this page" value={pg.when} onChange={(src) => commit((s) => { s.pages[page].when = src; })} error={pageErr('when')} />
        <p className="small muted">The board shows the <b>first</b> page, from the top of the list, whose condition is true. Put special pages (like a banner) above the normal one.</p>
        <div className="row"><button className="btn danger" disabled={scene.pages.length <= 1} onClick={() => { if (window.confirm(`Delete the page “${pg.id}” and its ${pg.widgets.length} item(s)?`)) st.getState().deletePage(page); }}>Delete page</button></div>
        <p className="small muted">Click an item on the screen, or in the list below it, to edit it.</p>
      </div>
    );
  }
  if (selection.length > 1) {
    const texts = preview.ops.map((o) => (o && o.op === 'text' ? o.text : ''));
    const al = (how: Align, label: string) => <button className="btn" onClick={() => st.getState().align(how, texts)}>{label}</button>;
    return (
      <div className="card inspector">
        <h3>{selection.length} items selected</h3>
        <div className="row">{al('left', 'Align left')}{al('hcenter', 'Centre ↔')}{al('right', 'Align right')}</div>
        <div className="row">{al('top', 'Align top')}{al('vcenter', 'Centre ↕')}{al('bottom', 'Align bottom')}</div>
        <div className="row">
          <button className="btn" onClick={() => st.getState().duplicateSelected()}>Duplicate</button>
          <select aria-label="copy to page" value="" onChange={(e) => { if (e.target.value !== '') st.getState().copyToPage(Number(e.target.value)); }}><option value="">Copy to page…</option>{scene.pages.map((p, i) => i !== page && <option key={i} value={i}>{p.id}</option>)}</select>
          <button className="btn danger" onClick={() => st.getState().deleteSelected()}>Delete</button>
        </div>
        <p className="small muted">Arrow keys move all of them by 1 px (Shift: 8 px).</p>
      </div>
    );
  }
  const i = selection[0]; const w = pg.widgets[i]; if (!w) return null;
  const E = (f: string) => errs(i, f);
  const kindName = { text: 'Text', bar: 'Bar', rect: 'Box', line: 'Line', icon: 'Icon', bitmap: 'Drawing / image' }[w.t];
  const all = preview.problems.filter((p) => p.path.startsWith(prefix(i)));
  return (
    <div className="card inspector">
      <h3>{kindName}</h3>
      {w.t === 'line' ? (
        <div className="g2"><Num label="From x" value={w.x1} onChange={(n) => edit(i, (x) => { (x as typeof w).x1 = n; })} error={E('x1')} /><Num label="From y" value={w.y1} onChange={(n) => edit(i, (x) => { (x as typeof w).y1 = n; })} error={E('y1')} />
          <Num label="To x" value={w.x2} onChange={(n) => edit(i, (x) => { (x as typeof w).x2 = n; })} error={E('x2')} /><Num label="To y" value={w.y2} onChange={(n) => edit(i, (x) => { (x as typeof w).y2 = n; })} error={E('y2')} /></div>
      ) : (
        <div className="g2"><Num label="x" value={w.x} onChange={(n) => edit(i, (x) => { (x as typeof w).x = n; })} error={E('x')} /><Num label="y" value={w.y} onChange={(n) => edit(i, (x) => { (x as typeof w).y = n; })} error={E('y')} /></div>
      )}
      {(w.t === 'bar' || w.t === 'rect') && (
        <div className="g2"><Num label="Width" min={1} value={w.w} onChange={(n) => edit(i, (x) => { (x as typeof w).w = n; })} error={E('w')} /><Num label="Height" min={1} value={w.h} onChange={(n) => edit(i, (x) => { (x as typeof w).h = n; })} error={E('h')} /></div>
      )}
      {w.t === 'text' && (
        <>
          <div className="g2">
            <label className="num"><span>Font</span><select value={w.font} onChange={(e) => edit(i, (x) => { (x as typeof w).font = e.target.value as never; })}>{FONTS.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
            <label className="num"><span>Align</span><select value={w.align ?? 'left'} onChange={(e) => edit(i, (x) => { (x as typeof w).align = e.target.value as never; })}><option value="left">left (x = left edge)</option><option value="center">centre (x = middle)</option><option value="right">right (x = right edge)</option></select></label>
          </div>
          <div className="lbl">Text (up to {LIMITS.textChars} fixed characters)</div>
          <TextEditor value={w.text} onChange={(t) => edit(i, (x) => { (x as typeof w).text = t; })} error={E('text')} />
          <p className="small muted">y is the text's baseline (the line the letters sit on).</p>
        </>
      )}
      {w.t === 'bar' && (
        <>
          <div className="lbl">Fill level (0-100)</div>
          <div className="cond-row">
            <select aria-label="fill source" value={VAR_OPTIONS.includes(w.value) ? w.value : '__expr'} onChange={(e) => edit(i, (x) => { (x as typeof w).value = e.target.value === '__expr' ? '50' : e.target.value; })}>
              {['battery.pct', 'fan.speed', 'ac.temp'].map((n) => <option key={n} value={n}>{varLabel(n)}</option>)}<option value="__expr">fixed number / expression…</option>
            </select>
            {!VAR_OPTIONS.includes(w.value) && <input type="text" aria-label="fill expression" className={E('value') ? 'invalid' : ''} value={w.value} spellCheck={false} onChange={(e) => edit(i, (x) => { (x as typeof w).value = e.target.value; })} />}
          </div>
          {E('value') && <div className="small danger-text">{E('value')}</div>}
          <label className="small"><input type="checkbox" checked={!!w.nub} onChange={(e) => edit(i, (x) => { (x as typeof w).nub = e.target.checked; })} /> Battery tip on the right</label>
        </>
      )}
      {w.t === 'rect' && <label className="small"><input type="checkbox" checked={!!w.fill} onChange={(e) => edit(i, (x) => { (x as typeof w).fill = e.target.checked; })} /> Filled</label>}
      {w.t === 'icon' && (
        <div className="icons">{ICON_NAMES.map((n) => (
          <button key={n} className={`icon-btn${w.name === n ? ' on' : ''}`} title={n} aria-label={n} onClick={() => edit(i, (x) => { (x as typeof w).name = n; })}>
            <svg viewBox="0 0 16 16" width="32" height="32">{ICON_ART[n].flatMap((row, y) => Array.from(row, (c, x) => (c === '#' ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" /> : null)))}</svg>
          </button>))}</div>
      )}
      {w.t === 'bitmap' && (
        <>
          <div className="g2"><Num label="Width" min={1} max={128} value={w.w} onChange={(n) => resizeBitmap(i, n, w.h)} error={E('w')} /><Num label="Height" min={1} max={64} value={w.h} onChange={(n) => resizeBitmap(i, w.w, n)} error={E('h')} /></div>
          <PixelGrid w={w} onChange={(b, k) => { if (k === 'start') st.getState().beginGesture(); st.getState().mutateLive((s) => { const t = s.pages[page].widgets[i]; if (t.t === 'bitmap') t.data = bitmapToBase64(b); }); if (k === 'end') st.getState().endGesture(); }} />
          <div className="row"><button className="btn" onClick={onAddImage}>Replace with an image…</button></div>
          {E('data') && <div className="small danger-text">{E('data')}</div>}
        </>
      )}
      <label className="small"><input type="checkbox" checked={!!w.invert} onChange={(e) => edit(i, (x) => { x.invert = e.target.checked || undefined; })} /> Invert (draw dark on lit pixels)</label>
      <ConditionEditor label="Show this item" value={w.show} onChange={(src) => edit(i, (x) => { x.show = src === '1' || src === '' ? undefined : src; })} error={E('show')} />
      {all.filter((p) => !/\.(x|y|w|h|x1|y1|x2|y2|text|value|show|data)$/.test(p.path)).map((p, k) => <div key={k} className="small danger-text">{p.message}</div>)}
      <div className="row">
        <button className="btn" onClick={() => st.getState().duplicateSelected()}>Duplicate</button>
        <select aria-label="copy to page" value="" onChange={(e) => { if (e.target.value !== '') st.getState().copyToPage(Number(e.target.value)); }}><option value="">Copy to page…</option>{scene.pages.map((p, k) => k !== page && <option key={k} value={k}>{p.id}</option>)}</select>
        <button className="btn danger" onClick={() => st.getState().deleteSelected()}>Delete</button>
      </div>
    </div>
  );

  function resizeBitmap(idx: number, nw: number, nh: number) {
    nw = Math.max(1, Math.min(128, nw || 1)); nh = Math.max(1, Math.min(64, nh || 1));
    commit((s) => {
      const t = s.pages[page].widgets[idx]; if (t.t !== 'bitmap') return;
      let old: Bitmap; try { old = bitmapFromBase64(t.data, t.w, t.h); } catch { old = { w: t.w, h: t.h, bits: new Uint8Array(t.w * t.h) }; }
      const nb: Bitmap = { w: nw, h: nh, bits: new Uint8Array(nw * nh) };
      for (let y = 0; y < Math.min(nh, old.h); y++) for (let x = 0; x < Math.min(nw, old.w); x++) nb.bits[y * nw + x] = old.bits[y * old.w + x];
      t.w = nw; t.h = nh; t.data = bitmapToBase64(nb);
    });
  }
}
