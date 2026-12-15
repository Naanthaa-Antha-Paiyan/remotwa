// Animations: choose a GIF (or several pictures), tune how it is converted, preview it, send it to the board, choose when it plays.
import { useEffect, useMemo, useRef, useState } from 'react';
import { client, useDeck } from '../../store';

import { type AnimInfo } from '../../ble/DeckClient';
import { ANIM_LIMITS, AnimError, encodeAnimation } from '../../display/anim';
import { DEFAULT_CONVERT, fpsFor, pickFrames, placeImage, rgbaToFrame } from '../../display/animImport';
import { decodeFiles, type SourceFrame } from '../../display/animDecode';
import { unpackFramebuffer } from '../../display/capture';
import { HeaderError, invertFrame, parseAnimationSource, type ByteLayout, type HeaderAnim } from '../../display/animHeader';

const STATUS: Record<number, string> = { 1: 'the file was damaged in transit', 2: 'chunks arrived out of order', 3: 'it does not fit in the free space on the board', 4: 'the board did not accept the file', 5: 'the board could not write to its flash' };
const MODES = [[0, 'Never (stored but not played)'], [1, 'When I have not touched it for a while (screensaver)'], [2, 'Always, instead of the normal screen']] as const;
const paint = (c: HTMLCanvasElement | null, px: Uint8Array) => {
  if (!c) return; const g = c.getContext('2d')!; const img = g.createImageData(128, 64);
  for (let i = 0; i < px.length; i++) img.data.set(px[i] ? [190, 235, 255, 255] : [8, 12, 18, 255], i * 4); g.putImageData(img, 0, 0);
};
const kb = (n: number) => `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;

export function AnimationCard() {
  const connected = useDeck((s) => s.status) === 'connected'; const has = connected && client.hasAnimation;
  const [src, setSrc] = useState<SourceFrame[]>([]); const [name, setName] = useState('');
  const [thr, setThr] = useState(DEFAULT_CONVERT.threshold); const [dither, setDither] = useState(false); const [lightLit, setLightLit] = useState(true);
  const [fit, setFit] = useState<'contain' | 'cover' | 'stretch'>('contain'); const [maxFrames, setMaxFrames] = useState(100); const [fps, setFps] = useState(10);
  const [busy, setBusy] = useState<string | null>(null); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [info, setInfo] = useState<AnimInfo | null>(null); const [mode, setMode] = useState(1); const [idle, setIdle] = useState(10);
  const [code, setCode] = useState(''); const [layout, setLayout] = useState<ByteLayout>('rows'); const [invert, setInvert] = useState(false);
  const [raw, setRaw] = useState<HeaderAnim | null>(null);                 // frames read from pasted code (used instead of pictures)
  const cv = useRef<HTMLCanvasElement>(null); const work = useRef<HTMLCanvasElement | null>(null);

  const refresh = async () => { try { const i = await client.readAnimationInfo(); setInfo(i); setMode(i.mode); setIdle(i.idleSec); } catch { setInfo(null); } };
  useEffect(() => { if (has) void refresh(); else setInfo(null); }, [has]);       // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => src.forEach((s) => s.close?.()), [src]);

  const total = raw ? raw.frames.length : src.length;
  const keep = useMemo(() => pickFrames(total, maxFrames), [total, maxFrames]);
  const frames = useMemo(() => {
    if (raw) return keep.map((i) => (invert ? invertFrame(raw.frames[i]) : raw.frames[i]));
    if (!src.length) return [] as Uint8Array[];
    const c = (work.current ??= document.createElement('canvas')); c.width = 128; c.height = 64; const g = c.getContext('2d', { willReadFrequently: true })!;
    return keep.map((i) => {
      const s = src[i]; const p = placeImage(s.w, s.h, fit);
      g.fillStyle = lightLit ? '#000' : '#fff'; g.fillRect(0, 0, 128, 64); g.drawImage(s.image, p.x, p.y, p.w, p.h);
      return rgbaToFrame(g.getImageData(0, 0, 128, 64).data, { threshold: thr, dither, lightLit });
    });
  }, [src, raw, invert, keep, thr, dither, lightLit, fit]);
  const encoded = useMemo(() => { if (!frames.length) return null; try { return { bytes: encodeAnimation(frames, fps), error: null as string | null }; } catch (e) { return { bytes: null, error: e instanceof AnimError ? e.message : String(e) }; } }, [frames, fps]);

  useEffect(() => {                                    // preview playback
    if (!frames.length) return; let i = 0; paint(cv.current, unpackFramebuffer(frames[0]));
    const t = setInterval(() => { i = (i + 1) % frames.length; paint(cv.current, unpackFramebuffer(frames[i])); }, 1000 / fps);
    return () => clearInterval(t);
  }, [frames, fps]);

  const pick = async (files: File[]) => {
    if (!files.length) return; setBusy('Reading…'); setMsg(null);
    try {
      const f = await decodeFiles(files); setRaw(null); setSrc(f); setName(files.length === 1 ? files[0].name : `${files.length} pictures`);
      setFps(fpsFor(f.map((x) => x.ms), Math.min(f.length, maxFrames)));
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(null); }
  };
  const readCode = (text: string, lay: ByteLayout, label: string) => {
    setMsg(null);
    try {
      const r = parseAnimationSource(text, lay); setRaw(r); setSrc([]); setName(label);
      const n = r.frames.length; setMaxFrames([20, 50, 100, 200, 400, 600].find((m) => m >= n) ?? 600);
      setFps(fpsFor(r.ms, Math.min(n, 600)));
    } catch (e) { setRaw(null); setMsg({ ok: false, text: e instanceof HeaderError ? `Could not read the code: ${e.message}` : String(e) }); }
  };
  const pickCode = async (files: File[]) => { if (files.length) { setBusy('Reading…'); try { const t = await files[0].text(); setCode(t.length > 200_000 ? '' : t); readCode(t, layout, files[0].name); } finally { setBusy(null); } } };
  const send = async () => {
    if (!encoded?.bytes) return; setBusy('Sending… 0%'); setMsg(null);
    try {
      const st = await client.uploadAnimation(encoded.bytes, (a, t) => setBusy(`Sending… ${Math.round((a / t) * 100)}%`));
      if (st !== 0) throw new Error(STATUS[st] ?? `status ${st}`);
      if (mode === 0) { await client.setAnimationSettings(1, idle); setMode(1); }
      await refresh(); setMsg({ ok: true, text: 'Stored on the board. It replaces the previous animation and survives a restart.' });
    } catch (e) { setMsg({ ok: false, text: `Could not send: ${e instanceof Error ? e.message : String(e)}. The board kept its previous animation.` }); } finally { setBusy(null); }
  };
  const applyMode = async () => { setBusy('Saving…'); try { const st = await client.setAnimationSettings(mode, idle); if (st !== 0) throw new Error(STATUS[st] ?? `status ${st}`); await refresh(); setMsg({ ok: true, text: 'Play setting saved on the board.' }); } catch (e) { setMsg({ ok: false, text: String(e instanceof Error ? e.message : e) }); } finally { setBusy(null); } };
  const del = async () => { if (!window.confirm('Delete the animation stored on the board?')) return; setBusy('Deleting…'); try { await client.deleteAnimation(); await refresh(); setMsg({ ok: true, text: 'Deleted from the board.' }); } catch (e) { setMsg({ ok: false, text: String(e instanceof Error ? e.message : e) }); } finally { setBusy(null); } };

  return (
    <div className="card anim">
      <h3>Animation</h3>
      {!connected ? <p className="small muted">Connect to the board to send an animation. You can still prepare one and see the preview.</p>
        : !client.hasAnimation ? <p className="small warn-text">This board's firmware has no animation support (needs 0.5.0 or newer). Flash the newer firmware (steps are in the README).</p>
        : info ? <p className="small">On the board: {info.present ? <b>{info.frames} frames · {info.fps} fps · {kb(info.bytes)}</b> : <b>no animation stored</b>}</p> : null}

      <div className="simple-cols">
        <div>
          <label className="btn">Choose a GIF or pictures<input type="file" accept="image/gif,image/png,image/webp,image/jpeg" multiple hidden onChange={(e) => { void pick(Array.from(e.target.files ?? [])); e.target.value = ''; }} /></label>
          <p className="small muted">A GIF works best. Or pick several pictures: they are used in name order as frames. Everything is converted on this computer.</p>
          <details className="opt" open={!!raw || undefined}>
            <summary><b>Or use code</b> (an Arduino .h file with the animation as 0x.. byte tables)</summary>
            <p className="small muted">Paste the code or choose the file. It is only read for its byte tables, never run. Works with files from image2cpp and similar tools, including GIF-to-array converters that give every frame as one 128×64 table.</p>
            <textarea className="code-in" rows={10} spellCheck={false} placeholder="#define MYANIM_WIDTH 128 …  const uint8_t frames[][1024] = { { 0xff, 0x00, … } };" value={code.length > 200_000 ? '' : code} onChange={(e) => setCode(e.target.value)} aria-label="animation code" />
            {code.length > 200_000 && <p className="small muted">Large file loaded ({kb(code.length)}) — not shown here.</p>}
            <div className="row">
              <label>Byte order <select value={layout} onChange={(e) => { const l = e.target.value as ByteLayout; setLayout(l); if (raw && code) readCode(code, l, name); }}><option value="rows">Rows of 8 pixels (most common)</option><option value="pages">Columns of 8 pixels (SSD1306 pages)</option></select></label>
              <button className="btn" disabled={!code.trim() || !!busy} onClick={() => readCode(code, layout, 'pasted code')}>Use this code</button>
              <label className="btn">Choose a .h file<input type="file" accept=".h,.c,.cpp,.ino,.txt,text/plain" hidden onChange={(e) => { void pickCode(Array.from(e.target.files ?? [])); e.target.value = ''; }} /></label>
            </div>
          </details>
          {raw && (
            <div className="opt-list">
              <label><input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} /> Swap lit and dark (if the preview looks inverted)</label>
              <label>Speed <input type="range" min={ANIM_LIMITS.fpsMin} max={ANIM_LIMITS.fpsMax} value={fps} onChange={(e) => setFps(Number(e.target.value))} /> {fps} frames/s</label>
              <label>Most frames to keep <select value={maxFrames} onChange={(e) => setMaxFrames(Number(e.target.value))}>{[20, 50, 100, 200, 400, 600].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
              {raw.width !== 128 || raw.height !== 64 ? <div className="small muted">The code's picture is {raw.width}×{raw.height}; it is centred on the 128×64 screen without scaling.</div> : null}
            </div>
          )}
          {src.length > 0 && !raw && (
            <div className="opt-list">
              <label>Brightness cut-off <input type="range" min={20} max={235} value={thr} onChange={(e) => setThr(Number(e.target.value))} /></label>
              <label><input type="checkbox" checked={dither} onChange={(e) => setDither(e.target.checked)} /> Dither (good for photos, bigger file)</label>
              <label><input type="checkbox" checked={lightLit} onChange={(e) => setLightLit(e.target.checked)} /> Light parts glow (turn off for dark drawings on white)</label>
              <label>Fit <select value={fit} onChange={(e) => setFit(e.target.value as typeof fit)}><option value="contain">Whole picture</option><option value="cover">Fill the screen (crops)</option><option value="stretch">Stretch</option></select></label>
              <label>Speed <input type="range" min={ANIM_LIMITS.fpsMin} max={ANIM_LIMITS.fpsMax} value={fps} onChange={(e) => setFps(Number(e.target.value))} /> {fps} frames/s</label>
              <label>Most frames to keep <select value={maxFrames} onChange={(e) => setMaxFrames(Number(e.target.value))}>{[20, 50, 100, 200, 400, 600].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
            </div>
          )}
        {has && (
        <div className="opt">
          <b>When should it play?</b>
          <select value={mode} onChange={(e) => setMode(Number(e.target.value))} aria-label="when the animation plays">{MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          {mode === 1 && <label>after <input type="number" min={3} max={3600} value={idle} onChange={(e) => setIdle(Math.max(3, Math.min(3600, Number(e.target.value) || 10)))} style={{ width: 70 }} /> seconds without a key press or knob turn</label>}
          <div><button className="btn" disabled={!!busy || (info?.mode === mode && info.idleSec === idle)} onClick={applyMode}>Save this setting</button></div>
          <div className="small muted">Any key press or knob turn brings the normal screen back. The display's own sleep timer (Settings) still switches the screen off after its delay.</div>
        </div>
      )}
        </div>
        <div>
          <canvas ref={cv} width={128} height={64} className="bigprev" aria-label="animation preview" />
          {(src.length > 0 || raw) && encoded && <p className={`small ${encoded.error ? 'danger-text' : 'muted'}`}>{encoded.error ?? `${name}: ${frames.length} of ${total} frames · ${kb(encoded.bytes!.length)} of ${ANIM_LIMITS.fileBytes / 1024} KB`}</p>}
          <div className="row">
            <button className="btn primary" disabled={!has || !encoded?.bytes || !!busy} onClick={send}>Send to the board</button>
            {info?.present && <button className="btn" disabled={!!busy} onClick={del}>Delete from board</button>}
          </div>
        </div>
      </div>

      {busy && <p className="small" role="status">{busy}</p>}
      {msg && <p className={`small ${msg.ok ? '' : 'danger-text'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}
