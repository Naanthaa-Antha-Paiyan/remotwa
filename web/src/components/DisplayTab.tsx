// Display tab: pick a look, make it yours (SimpleEditor), try it on the board (not saved) or save it, revert, capture the real screen.
// Works without a board connected.
import { useEffect, useMemo, useRef, useState } from 'react';
import { client, useDeck } from '../store';
import { Command, RESULT_LABELS } from '../protocol/ids';
import { LIMITS } from '../display/ops';
import { SCREEN_H, SCREEN_W, pixelDiff, unpackFramebuffer } from '../display/capture';
import { useScene } from '../display/sceneStore';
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
  const scene = useScene((s) => s.scene); const saved = useScene((s) => s.saved);
  const st = useScene; const preview = usePreview();
  const [live, setLive] = useState(true);
  const [msg, setMsg] = useState<Msg | null>(null); const [busy, setBusy] = useState(false);
  const [devState, setDevState] = useState<'none' | 'sending' | 'previewing' | 'error'>('none');
  const [capture, setCapture] = useState<Uint8Array | null>(null);
  const capCv = useRef<HTMLCanvasElement>(null); const lastSent = useRef<string>('');

  const dirty = useMemo(() => JSON.stringify(scene) !== JSON.stringify(saved), [scene, saved]);
  const hasDisplay = connected && client.hasDisplay;

  // ---- live apply: debounced writes of every valid scene; never sends an invalid one ----
  useEffect(() => {
    if (!hasDisplay || !live || !preview.bytes) return;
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
  }, [hasDisplay, live, preview.bytes]);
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
  const doCapture = () => run('Capture', async () => { setCapture(await client.captureScreen()); return 'Captured the real screen.'; });
  useEffect(() => {
    const c = capCv.current; if (!c || !capture) return; const px = unpackFramebuffer(capture); c.width = SCREEN_W; c.height = SCREEN_H;
    const g = c.getContext('2d')!; const im = g.createImageData(SCREEN_W, SCREEN_H);
    for (let i = 0; i < px.length; i++) { im.data.set(px[i] ? [190, 235, 255, 255] : [8, 12, 18, 255], i * 4); } g.putImageData(im, 0, 0);
  }, [capture]);
  const diff = capture ? pixelDiff(unpackFramebuffer(capture), preview.activePixels) : null;

  const devLabel = !hasDisplay ? (connected ? 'This board has no display engine (firmware older than 0.4.0).' : 'Not connected: you can keep editing; your work is kept on this computer.')
    : devState === 'sending' ? 'Sending to the board…' : devState === 'error' ? 'The board did not accept the last change.'
    : devState === 'previewing' && dirty ? 'Previewing on device (not saved). Unplugging the board returns it to the last saved scene.'
    : dirty ? 'Changed since the last save.' : 'The board shows the last saved screen.';
  const canSend = hasDisplay && preview.ok && !busy;

  return (
    <div className="display-ed">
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
        {preview.problems.length > 0 && (
          <div className="problems"><div className="small danger-text"><b>This scene can't be sent yet:</b></div>
            <ul>{preview.problems.map((p, i) => <li key={i} className="small danger-text">{p.path ? <code>{p.path}</code> : null} {p.message}</li>)}</ul></div>
        )}
        {capture && (
          <div className="capture-box">
            <div className="small"><b>Real screen</b> (captured){diff !== null && <> · {diff === 0 ? 'identical to the preview of the page shown now' : `${diff} pixels differ from the preview of the page shown now (small letter-shape differences are normal)`}</>}</div>
            <canvas ref={capCv} className="capture" aria-label="captured device screen" style={{ width: 128 * 3, height: 64 * 3 }} />
            <button className="btn ghost" onClick={() => setCapture(null)}>Hide</button>
          </div>
        )}
      </div>

      <SimpleEditor preview={preview} />
    </div>
  );
}
