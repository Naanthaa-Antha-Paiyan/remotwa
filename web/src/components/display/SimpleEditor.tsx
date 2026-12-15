// The simple way to design the screen: pick a look, change a few plain options, see the result.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PRESETS, buildPreset, presetById, type Options, type Preset } from '../../display/presets';
import { DEFAULT_SCENARIO, SCENARIO_PRESETS, scenarioVars, useScene } from '../../display/sceneStore';
import { pixelsFor, type Preview } from './usePreview';
import { AnimationCard } from './AnimationCard';
import { WidgetsCard } from './WidgetsCard';

const KEY = 'deckSimple';
interface Simple { preset: string; options: Options }
function loadSimple(): Simple | null { try { const r = localStorage.getItem(KEY); return r ? (JSON.parse(r) as Simple) : null; } catch { return null; } }
const saveSimple = (s: Simple) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ } };

function paint(c: HTMLCanvasElement | null, px: Uint8Array) {
  if (!c) return; const g = c.getContext('2d')!; const img = g.createImageData(128, 64);
  for (let i = 0; i < px.length; i++) img.data.set(px[i] ? [190, 235, 255, 255] : [8, 12, 18, 255], i * 4);
  g.putImageData(img, 0, 0);
}
function Thumb({ preset, active }: { preset: Preset; active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const px = useMemo(() => pixelsFor(buildPreset(preset.id, {}), scenarioVars({ ...DEFAULT_SCENARIO, banner: false })), [preset]);
  useEffect(() => paint(ref.current, px), [px]);
  return <canvas ref={ref} width={128} height={64} className={`thumb${active ? ' on' : ''}`} />;
}

export function SimpleEditor({ preview, onAdvanced }: { preview: Preview; onAdvanced: () => void }) {
  const scene = useScene((s) => s.scene); const scenario = useScene((s) => s.scenario);
  const [simple, setSimple] = useState<Simple>(() => loadSimple() ?? { preset: 'default', options: {} });
  const preset = presetById(simple.preset) ?? PRESETS[0];
  const options: Options = { ...preset.defaults, ...simple.options };
  const built = useMemo(() => JSON.stringify(buildPreset(preset.id, options)), [preset, simple]);   // eslint-disable-line react-hooks/exhaustive-deps
  const custom = JSON.stringify({ v: 1, pages: scene.pages }) !== built;                       // the layout was changed in Advanced / JSON
  const big = useRef<HTMLCanvasElement>(null);
  useEffect(() => paint(big.current, preview.activePixels), [preview.activePixels]);

  const apply = (next: Simple) => {
    setSimple(next); saveSimple(next);
    const b = buildPreset(next.preset, { ...presetById(next.preset)!.defaults, ...next.options });
    useScene.getState().mutateLive((s) => { s.pages = b.pages; });      // no undo entries for every keystroke
    useScene.getState().select([]); useScene.getState().selectPage(0);
  };
  const choose = (id: string) => {
    if (custom && !window.confirm('Choosing a look replaces your advanced layout. Continue?')) return;
    useScene.getState().commit((s) => { s.pages = buildPreset(id, {}).pages; });        // one undo step (also available in Advanced)
    const next = { preset: id, options: {} }; setSimple(next); saveSimple(next);
    useScene.getState().select([]); useScene.getState().selectPage(0);
  };
  const setOpt = (id: string, v: boolean | string) => apply({ preset: preset.id, options: { ...simple.options, [id]: v } });
  const set = (p: Partial<typeof scenario>) => useScene.getState().setScenario(p);

  return (
    <div className="simple">
      <div className="card">
        <h3>1 · Pick a look</h3>
        <div className="looks">
          {PRESETS.map((p) => (
            <button key={p.id} className={`look${!custom && p.id === preset.id ? ' sel' : ''}`} onClick={() => choose(p.id)} aria-pressed={!custom && p.id === preset.id}>
              <Thumb preset={p} active={!custom && p.id === preset.id} />
              <b>{p.name}</b><span className="small muted">{p.description}</span>
            </button>
          ))}
        </div>
        {custom && <p className="small warn-text">Your screen is a custom layout made in Advanced. Pick a look above to replace it, or keep editing it in <button className="btn ghost" onClick={onAdvanced}>Advanced</button>.</p>}
      </div>

      <div className="simple-cols">
        <div className="card">
          <h3>2 · Make it yours</h3>
          {custom ? <p className="small muted">The options below belong to the “{preset.name}” look. Pick it again to use them.</p> : preset.options.length === 0 ? <p className="small muted">The factory screen has nothing to change. Pick another look to customize it.</p> : null}
          {!custom && preset.options.map((o) => (
            <div className="opt" key={o.id}>
              {o.type === 'toggle' && <label><input type="checkbox" checked={!!options[o.id]} onChange={(e) => setOpt(o.id, e.target.checked)} /> {o.label}</label>}
              {o.type === 'choice' && <label>{o.label}<div className="seg-choice">{o.choices!.map(([v, l]) => <button key={v} className={`btn${options[o.id] === v ? ' primary' : ''}`} onClick={() => setOpt(o.id, v)}>{l}</button>)}</div></label>}
              {o.type === 'text' && (() => { const max = o.maxFor ? o.maxFor(options) : 16; return (
                <label>{o.label}<input type="text" className="wide" maxLength={max} value={String(options[o.id] ?? '')} onChange={(e) => setOpt(o.id, e.target.value)} /><span className="small muted">{String(options[o.id] ?? '').length}/{max} letters fit across the screen</span></label>); })()}
              {o.hint && <div className="small muted">{o.hint}</div>}
            </div>
          ))}
        </div>
        <div className="card">
          <h3>3 · See it</h3>
          <canvas ref={big} width={128} height={64} className="bigprev" aria-label="preview of the screen" />
          <p className="small muted">Approximate preview of the board's 0.96″ screen. Letter shapes differ a little on the real display.</p>
          <div className="small muted">Preview as if…</div>
          <div className="row">
            {[['Normal', { fanOn: true, acOn: true, lightOn: false, banner: false, usb: false, battery: 80 }] as const, ...SCENARIO_PRESETS.filter(([n]) => ['Everything off', 'Low battery', 'USB power', 'Button just pressed'].includes(n))].map(([n, p]) => <button key={n} className="btn" onClick={() => set(p)}>{n}</button>)}
          </div>
        </div>
      </div>
      <WidgetsCard />
      <AnimationCard />
    </div>
  );
}
