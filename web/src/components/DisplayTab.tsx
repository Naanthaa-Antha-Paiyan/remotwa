// Display editor (M6b): visual layout editor + JSON view of the same scene, preview with sample values,
// try-on-device (not saved) vs save, revert, capture of the real screen. Works without a board connected.
import { useEffect, useMemo, useRef, useState } from 'react';
import { client, useDeck } from '../store';
import { Command, RESULT_LABELS } from '../protocol/ids';
import { FACTORY_SCENE } from '../display/default';
import { TEMPLATES } from '../display/templates';
import { LIMITS } from '../display/ops';
import { SCREEN_H, SCREEN_W, pixelDiff, unpackFramebuffer } from '../display/capture';
import { useScene } from '../display/sceneStore';
import { newWidget } from '../display/model';
import { bitmapToBase64, emptyBitmap } from '../display/bitmap';
import { CanvasStage } from './display/CanvasStage';
import { Inspector } from './display/Inspector';
import { LayerList, PagesPanel } from './display/PagesPanel';
import { ScenarioPanel } from './display/ScenarioPanel';
import { ImageImport } from './display/ImageImport';
import { usePreview } from './display/usePreview';
import { SimpleEditor } from './display/SimpleEditor';

type Msg = { kind: 'ok' | 'warn' | 'err'; text: string };

function Budget({ b }: { b: { bytes: number; pages: number; widgets: number; maxWidgetsInPage: number } }) {
  const pct = Math.min(100, Math.round((b.bytes / LIMITS.bytes) * 100)); const over = b.bytes > LIMITS.bytes;
  const cls = over ? 'over' : pct >= 85 ? 'warn' : '';
  return (
    <div className="budget" aria-label="size budget">
      <div className={`meter ${cls}`}><div style={{ width: `${pct}%` }} /></div>
      <span className={over ? 'danger-text small' : 'small muted'}>{b.bytes} / {LIMITS.bytes} bytes · pages {b.pages}/{LIMITS.pages} · widgets {b.widgets} (most on one page: {b.maxWidgetsInPage}/{LIMITS.widgetsPerPage})</span>
    </div>
  );
}

export function DisplayTab() {
  const status = useDeck((s) => s.status); const connected = status === 'connected';
  const scene = useScene((s) => s.scene); const saved = useScene((s) => s.saved); const past = useScene((s) => s.past); const future = useScene((s) => s.future);
  const jsonText = useScene((s) => s.jsonText); const jsonError = useScene((s) => s.jsonError);
  const st = useScene; const preview = usePreview();
  const [mode, setMode] = useState<'simple' | 'visual' | 'json'>('simple');
  const [zoom, setZoom] = useState(5); const [grid, setGrid] = useState(true); const [snapOn, setSnapOn] = useState(false);
  const [live, setLive] = useState(true);
  const [msg, setMsg] = useState<Msg | null>(null); const [busy, setBusy] = useState(false);
  const [devState, setDevState] = useState<'none' | 'sending' | 'previewing' | 'error'>('none');
  const [imageFile, setImageFile] = useState<File | null>(null); const [imageReplace, setImageReplace] = useState(false);
  const [capture, setCapture] = useState<Uint8Array | null>(null);
  const capCv = useRef<HTMLCanvasElement>(null); const lastSent = useRef<string>('');

  const dirty = useMemo(() => JSON.stringify(scene) !== JSON.stringify(saved), [scene, saved]);
  const hasDisplay = connected && client.hasDisplay;
  const locked = jsonError !== null;

  // ---- live apply: debounced BLE writes of every valid scene; never sends an invalid one ----
  useEffect(() => {
    if (!hasDisplay || !live || !preview.bytes || locked) return;
    const hex = Array.from(preview.bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    if (hex === lastSent.current) return;
    const bytes = preview.bytes;
    const t = setTimeout(async () => {
      setDevState('sending');
      try {
        const code = await client.writeDisplay(bytes);
        if (code !== 0) { setDevState('error'); setMsg({ kind: 'err', text: `The board rejected this scene (${RESULT_LABELS[code] ?? code}). It keeps showing the previous screen.` }); return; }
        lastSent.current = hex; setDevState('previewing');
      } catch (e) { setDevState('error'); setMsg({ kind: 'err', text: `Could not reach the board: ${(e as Error).message}` }); }
    }, 450);
    return () => clearTimeout(t);
  }, [hasDisplay, live, preview.bytes, locked]);
  useEffect(() => { if (!connected) { lastSent.current = ''; setDevState('none'); } }, [connected]);   // reconnecting re-sends the current edit

  const run = async (what: string, fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ kind: 'ok', text: await fn() }); } catch (e) { setMsg({ kind: 'err', text: `${what}: ${(e as Error).message}` }); }
    setBusy(false);
  };
  const save = () => run('Save', async () => {
    if (!preview.bytes) throw new Error('fix the problems first');
    const code = await client.writeDisplay(preview.bytes); if (code !== 0) throw new Error(`the board rejected it (${RESULT_LABELS[code] ?? code})`);
    if ((await client.command(Command.DisplaySave)) !== 0) throw new Error('the board could not store it');
    st.getState().markSaved(); setDevState('none');
    return 'Saved on the board. It will show this screen after every restart.';
  });
  const revert = () => run('Revert', async () => {
    if (hasDisplay) await client.command(Command.DisplayReload);
    st.getState().revert(); lastSent.current = ''; setDevState('none');
    return 'Back to the last saved screen.';
  });
  const resetDefault = () => run('Reset', async () => {
    if (!window.confirm('Go back to the built-in default screen? This replaces your current layout (you can undo it here) and, if connected, deletes the scene saved on the board.')) return 'Reset cancelled.';
    if (hasDisplay) { const s = await client.command(Command.DisplayReset); if (s !== 0) throw new Error(`the board answered ${s}`); }
    st.getState().setScene(FACTORY_SCENE); st.getState().markSaved(); lastSent.current = ''; setDevState('none');
    return 'Back to the built-in default screen.';
  });
  const doCapture = () => run('Capture', async () => { setCapture(await client.captureScreen()); return 'Captured the real screen.'; });
  useEffect(() => {
    const c = capCv.current; if (!c || !capture) return; const px = unpackFramebuffer(capture); c.width = SCREEN_W; c.height = SCREEN_H;
    const g = c.getContext('2d')!; const im = g.createImageData(SCREEN_W, SCREEN_H);
    for (let i = 0; i < px.length; i++) { im.data.set(px[i] ? [190, 235, 255, 255] : [8, 12, 18, 255], i * 4); } g.putImageData(im, 0, 0);
  }, [capture]);
  const diff = capture ? pixelDiff(unpackFramebuffer(capture), preview.activePixels) : null;

  const applyTemplate = (id: string) => {
    const t = TEMPLATES.find((x) => x.id === id); if (!t) return;
    if (dirty && !window.confirm(`Replace the current layout with “${t.name}”? You can undo this.`)) return;
    st.getState().setScene(t.scene); st.getState().select([]);
  };
  const exportJson = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(scene, null, 2)], { type: 'application/json' })); a.download = 'deckdeck-display.json'; a.click(); URL.revokeObjectURL(a.href); };
  const importJson = async (f: File) => {
    st.getState().editJson(await f.text());
    if (useScene.getState().jsonError) setMode('json'); else setMsg({ kind: 'ok', text: `Imported “${f.name}”. You can undo this.` });
  };
  const addDrawing = () => st.getState().addWidgetData({ t: 'bitmap', x: 56, y: 24, w: 16, h: 16, data: bitmapToBase64(emptyBitmap(16, 16)) });

  const devLabel = !hasDisplay ? (connected ? 'This board has no display engine (firmware older than 0.4.0).' : 'Not connected: you can keep editing; your work is kept on this computer.')
    : devState === 'sending' ? 'Sending to the board…' : devState === 'error' ? 'The board did not accept the last change.'
    : devState === 'previewing' && dirty ? 'Previewing on device (not saved). Unplugging the board returns it to the last saved scene.'
    : dirty ? 'Changed since the last save.' : 'The board shows the last saved screen.';
  const canSend = hasDisplay && preview.ok && !locked && !busy;

  return (
    <div className="display-ed">
      <div className="card">
        <div className="row between">
          <div><h2>Display</h2><p className="sub">{mode === 'simple' ? 'Pick a look for the little screen, then make it yours.' : 'Design what the OLED shows. Pages are tried top to bottom; the first one whose condition is true is shown.'}</p></div>
          <div className="seg" role="tablist" aria-label="editor view">
            <button className="tab" role="tab" aria-selected={mode === 'simple'} onClick={() => setMode('simple')}>Simple</button>
            <button className="tab" role="tab" aria-selected={mode === 'visual'} onClick={() => setMode('visual')}>Advanced</button>
            <button className="tab" role="tab" aria-selected={mode === 'json'} onClick={() => setMode('json')}>JSON</button>
          </div>
        </div>
        {mode !== 'simple' && <div className="row">
          <select aria-label="starter template" value="" onChange={(e) => { if (e.target.value) applyTemplate(e.target.value); }}>
            <option value="">Start from a template…</option>{TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.description}</option>)}
          </select>
          <button className="btn danger" disabled={busy} onClick={resetDefault}>Reset to default</button>
          <span className="sep" />
          <button className="btn" disabled={!past.length} onClick={() => st.getState().undo()}>Undo</button>
          <button className="btn" disabled={!future.length} onClick={() => st.getState().redo()}>Redo</button>
          <span className="sep" />
          <button className="btn" onClick={exportJson}>Export JSON</button>
          <label className="btn">Import JSON<input type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importJson(f); e.target.value = ''; }} /></label>
        </div>}
      </div>

      <div className="card devbar">
        <div className="row">
          <span className={`dev-state ${devState}`}>{devLabel}</span>
        </div>
        <div className="row">
          <button className="btn primary" disabled={!canSend || !dirty && devState !== 'previewing'} onClick={save}>Save on device</button>
          <button className="btn" disabled={!dirty || busy} onClick={revert}>Revert to last saved</button>
          <button className="btn" disabled={!hasDisplay || busy} onClick={doCapture}>Capture device screen</button>
          <label className="small"><input type="checkbox" checked={live} onChange={(e) => { setLive(e.target.checked); if (!e.target.checked) { lastSent.current = ''; setDevState('none'); } }} /> Show changes on the board while I edit</label>
        </div>
        <Budget b={preview.budget} />
        {msg && <p className={msg.kind === 'err' ? 'small danger-text' : 'small'} role="status">{msg.text}</p>}
        {preview.problems.length > 0 && !locked && (
          <div className="problems"><div className="small danger-text"><b>This scene can't be sent yet:</b></div>
            <ul>{preview.problems.map((p, i) => <li key={i} className="small danger-text">{p.path ? <code>{p.path}</code> : null} {p.message}</li>)}</ul></div>
        )}
      </div>

      {locked && (
        <div className="card lock" role="alert"><b>Fix the JSON to continue.</b> <span className="danger-text">{jsonError}</span>
          <p className="small muted">The visual editor is paused. The board and the preview keep using your last valid scene until the JSON is fixed.</p>
          {mode === 'visual' && <button className="btn" onClick={() => setMode('json')}>Open the JSON</button>} <button className="btn" onClick={() => st.getState().clearJsonLock()}>Discard the broken text</button></div>
      )}

      {mode === 'simple' ? (
        <SimpleEditor preview={preview} onAdvanced={() => setMode('visual')} />
      ) : mode === 'json' ? (
        <div className="card">
          <textarea className="json" aria-label="scene JSON" spellCheck={false} rows={26} value={jsonText ?? JSON.stringify(scene, null, 2)} onChange={(e) => st.getState().editJson(e.target.value)} />
          <p className="small muted">This is the same scene the visual editor shows. Changes appear in the preview as soon as the JSON is valid.</p>
        </div>
      ) : (
        <>
          <div className={`card toolbar${locked ? ' disabled' : ''}`}>
            <div className="row">
              <span className="lbl">Add</span>
              {(['text', 'bar', 'rect', 'line', 'icon'] as const).map((k) => <button key={k} className="btn" disabled={locked} onClick={() => st.getState().addWidget(k)}>{({ text: 'Text', bar: 'Bar', rect: 'Box', line: 'Line', icon: 'Icon' })[k]}</button>)}
              <button className="btn" disabled={locked} onClick={addDrawing}>Drawing</button>
              <label className="btn">Image…<input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setImageReplace(false); setImageFile(f); } e.target.value = ''; }} /></label>
              <span className="sep" />
              <label className="small">Zoom <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>{[4, 5, 6, 7, 8].map((z) => <option key={z} value={z}>{z}×</option>)}</select></label>
              <label className="small"><input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> Pixel grid</label>
              <label className="small"><input type="checkbox" checked={snapOn} onChange={(e) => setSnapOn(e.target.checked)} /> Snap to 4 px</label>
            </div>
          </div>
          {imageFile && <ImageImport file={imageFile} replace={imageReplace} onDone={() => setImageFile(null)} />}
          <div className={`layout${locked ? ' disabled' : ''}`} aria-disabled={locked}>
            <PagesPanel preview={preview} />
            <div className="center">
              <div className="card">
                <div className="row between"><h3>Editing “{scene.pages[useScene.getState().page]?.id}”</h3>
                  {preview.active !== useScene.getState().page && <span className="small muted">With the sample values the board would show “{scene.pages[preview.active]?.id ?? 'nothing'}”, not this page.</span>}</div>
                <CanvasStage preview={preview} zoom={zoom} grid={grid} snapOn={snapOn} />
                <LayerList preview={preview} />
                {capture && (
                  <div className="capture-box">
                    <div className="small"><b>Real screen</b> (captured){diff !== null && <> · {diff === 0 ? 'identical to the preview of the page shown now' : `${diff} pixels differ from the preview of the page shown now (small letter-shape differences are normal; match the sample values to the board's state to compare fairly)`}</>}</div>
                    <canvas ref={capCv} className="capture" aria-label="captured device screen" style={{ width: 128 * 3, height: 64 * 3 }} />
                    <button className="btn ghost" onClick={() => setCapture(null)}>Hide</button>
                  </div>
                )}
              </div>
              <ScenarioPanel />
            </div>
            <Inspector preview={preview} onAddImage={() => { const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.onchange = () => { const file = f.files?.[0]; if (file) { setImageReplace(true); setImageFile(file); } }; f.click(); }} />
          </div>
        </>
      )}
      <p className="small muted">Shortcuts on the screen: arrows move by 1 px (Shift 8), Ctrl+Z / Ctrl+Y undo / redo, Ctrl+D duplicate, Ctrl+C / Ctrl+V copy / paste, Delete removes, Shift+click selects several.</p>
    </div>
  );
}
void newWidget;
