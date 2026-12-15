import { useEffect, useState } from 'react';
import { shortAction } from '../devices/library';
import { isFresh } from '../live';
import { ActionType, KEY_NAMES, KNOB_CONTEXT_NAMES, KNOB_MODE_LABELS, KNOB_TURN_LABELS, KnobTurn, MACRO_STEPS, NUM_MACROS } from '../protocol/ids';
import type { Config } from '../protocol/codec';
import { useDeck } from '../store';
import { ActionPicker } from './ActionPicker';
import { DeviceNameCard } from './DeviceNameCard';

// Layout mirrors the case: top row 1-4 + knob, bottom row 1-4 + the big hero key.
const GRID: Array<number | 'knob'> = [0, 1, 2, 3, 'knob', 4, 5, 6, 7, 8];

function NumberField({ label, hint, value, min, max, unit, onChange }: { label: string; hint?: string; value: number; min: number; max: number; unit?: string; onChange: (n: number) => void }) {
  const bad = !Number.isFinite(value) || value < min || value > max;
  return (
    <label className="field">
      <span>{label}{hint && <div className="hint">{hint}</div>}</span>
      <span>
        <input type="number" value={value} min={min} max={max} className={bad ? 'invalid' : ''} onChange={(e) => onChange(Math.round(Number(e.target.value)))} />
        {' '}{unit} <span className="muted small">({min}-{max})</span>
      </span>
    </label>
  );
}

function KeyPanel({ c, index }: { c: Config; index: number }) {
  const edit = useDeck((s) => s.edit);
  const k = c.keys[index];
  return (
    <div className="card">
      <h2>{KEY_NAMES[index]}</h2>
      <p className="sub">What this key does. With a hold action set, the short press fires when you release the key, and the hold fires after {c.holdMs} ms.</p>
      <div className="row"><span className="lbl">Short press</span><ActionPicker name={`${KEY_NAMES[index]} short press`} value={k.press} onChange={(a) => edit((d) => { d.keys[index].press = a; })} /></div>
      <div className="row"><span className="lbl">Hold</span><ActionPicker name={`${KEY_NAMES[index]} hold`} value={k.hold} onChange={(a) => edit((d) => { d.keys[index].hold = a; })} /></div>
    </div>
  );
}

function KnobPanel({ c }: { c: Config }) {
  const edit = useDeck((s) => s.edit);
  return (
    <div className="card">
      <h2>Knob</h2>
      <div className="row"><label className="lbl" htmlFor="knob-mode">What the knob does</label>
        <select id="knob-mode" value={c.knobMode} onChange={(e) => edit((d) => {
          d.knobMode = Number(e.target.value);
          if (d.knobMode === 4 && d.knobCw.type === ActionType.None && d.knobCcw.type === ActionType.None && d.knobPush.type === ActionType.None) {   // start from something useful: volume
            d.knobCw = { type: ActionType.Media, param: 5 }; d.knobCcw = { type: ActionType.Media, param: 6 }; d.knobPush = { type: ActionType.Media, param: 7 };
          }
        })}>{KNOB_MODE_LABELS.map((l, i) => <option key={i} value={i}>{l}</option>)}</select>
      </div>
      {c.knobMode === 4 ? (
        <>
          <p className="sub">The knob always does these, whatever you pressed last. One action per click; a fast spin sends up to 4 at a time.</p>
          <div className="row"><span className="lbl">Turn clockwise</span><ActionPicker name="Knob clockwise" value={c.knobCw} onChange={(a) => edit((d) => { d.knobCw = a; })} /></div>
          <div className="row"><span className="lbl">Turn counter-clockwise</span><ActionPicker name="Knob counter-clockwise" value={c.knobCcw} onChange={(a) => edit((d) => { d.knobCcw = a; })} /></div>
          <div className="row"><span className="lbl">Push</span><ActionPicker name="Knob push" value={c.knobPush} onChange={(a) => edit((d) => { d.knobPush = a; })} /></div>
        </>
      ) : (<>
      <p className="sub">{c.knobMode === 0 ? 'The knob controls whichever appliance you pressed last.' : `The knob always controls the ${KNOB_CONTEXT_NAMES[c.knobMode - 1].toLowerCase()}, even after you press other keys.`} Step is how far one click moves it; a negative step reverses the direction.</p>
      <table>
        <thead><tr><th>Target</th><th>Turning</th><th>Step</th><th>Pushing</th></tr></thead>
        <tbody>
          {c.knob.map((k, i) => (
            <tr key={i}>
              <td>{KNOB_CONTEXT_NAMES[i]}</td>
              <td><select aria-label={`${KNOB_CONTEXT_NAMES[i]} turn`} value={k.turn} onChange={(e) => edit((d) => { d.knob[i].turn = Number(e.target.value); })}>
                {Object.values(KnobTurn).filter((v): v is number => typeof v === 'number').map((v) => <option key={v} value={v}>{KNOB_TURN_LABELS[v]}</option>)}
              </select></td>
              <td><input type="number" aria-label={`${KNOB_CONTEXT_NAMES[i]} step`} className={k.step === 0 || Math.abs(k.step) > 5 ? 'invalid' : ''} style={{ width: 64 }} value={k.step} min={-5} max={5}
                onChange={(e) => edit((d) => { d.knob[i].step = Math.round(Number(e.target.value)); })} /></td>
              <td><ActionPicker name={`Knob push while on ${KNOB_CONTEXT_NAMES[i]}`} value={k.push} allowMacro={false} onChange={(a) => edit((d) => { d.knob[i].push = a; })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      </>)}
    </div>
  );
}

/** Current time, re-read every `ms`; `null` stops the timer (nothing on screen depends on it). */
function useNow(ms: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (ms === null) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** Arrow keys move between the keys the way they sit on the deck (5 columns: 4 keys + knob / hero key). */
function arrowMove(e: React.KeyboardEvent<HTMLDivElement>) {
  const d = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -5, ArrowDown: 5 } as Record<string, number>)[e.key]; if (!d) return;
  const all = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button.key')); const i = all.indexOf(document.activeElement as HTMLButtonElement);
  const n = all[i + d]; if (i < 0 || !n) return; e.preventDefault(); n.focus();
}

export function KeysTab({ c }: { c: Config }) {
  const [sel, setSel] = useState<number | 'knob'>(4);
  const [follow, setFollow] = useState(false);
  const live = useDeck((s) => s.live);
  const connected = useDeck((s) => s.status === 'connected');
  const recent = Math.max(live.knobLast?.at ?? 0, live.knobPushAt ?? 0);
  const [tickMs, setTickMs] = useState<number | null>(null);
  const now = useNow(tickMs);
  useEffect(() => { setTickMs(!connected ? null : Date.now() - recent < 1500 ? 100 : live.lastIr || live.knobLast ? 1000 : null); }, [connected, recent, live.lastIr, live.knobLast, now]);   // fast only while the knob flash shows
  useEffect(() => { if (follow && live.lastKey) setSel(live.lastKey.id); }, [follow, live.lastKey]);
  const knobFlash = isFresh(live.knobLast?.at, now, 700);
  const knobPush = isFresh(live.knobPushAt, now, 400);
  return (
    <>
      <div className="card">
        <h2>Keys and knob</h2>
        <p className="sub">Click a key to edit it. {connected ? 'Keys light up while you hold them on the device.' : 'Connect to see live key presses.'}</p>
        <div className="keymap" role="group" aria-label="Key layout. Use the arrow keys to move between keys." onKeyDown={arrowMove}>
          {GRID.map((g) => g === 'knob'
            ? <button key="knob" className={`key knob ${sel === 'knob' ? 'sel' : ''} ${knobFlash || knobPush ? 'live' : ''}`} onClick={() => setSel('knob')} aria-pressed={sel === 'knob'}>
                <span className="keyname">Knob</span>
                <span className="keyact">{knobPush ? 'pushed' : knobFlash ? (live.knobLast!.delta > 0 ? '↻ +1' : '↺ -1') : ''}</span>
                {live.knobTotal !== 0 && <span className="keyact" title="net clicks since connecting">net {live.knobTotal > 0 ? '+' : ''}{live.knobTotal}</span>}
              </button>
            : <button key={g} aria-pressed={sel === g} title={KEY_NAMES[g]}
                className={`key ${g === 8 ? 'hero' : ''} ${sel === g ? 'sel' : ''} ${live.down.includes(g) ? 'live' : ''} ${live.holdFired.includes(g) ? 'held' : ''}`}
                onClick={() => setSel(g)}>
                <span className="keyname">{KEY_NAMES[g]}</span>
                <span className="keyact">{shortAction(c.keys[g].press, c.texts)}</span>
                {c.keys[g].hold.type !== 0 && <span className="keyact">hold: {shortAction(c.keys[g].hold, c.texts)}</span>}
              </button>)}
        </div>
        <p className="keymap-legend small muted"><span>Row 1 (top): keys 1–4 and the knob</span><span>Row 2 (bottom, appliances): keys 1–4 and the hero key</span></p>
        <div className="livebar">
          <label><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Select the key I press on the device</label>
          {live.lastIr && <span>Last IR sent: <strong>{live.lastIr.label}</strong> ({Math.max(0, Math.round((now - live.lastIr.at) / 1000))} s ago)</span>}
        </div>
      </div>
      {sel === 'knob' ? <KnobPanel c={c} /> : <KeyPanel c={c} index={sel} />}
    </>
  );
}

export function MacrosTab({ c }: { c: Config }) {
  const edit = useDeck((s) => s.edit);
  return (
    <div className="grid2">
      {Array.from({ length: NUM_MACROS }, (_, i) => {
        const m = c.macros[i];
        return (
          <div className="card" key={i} style={{ marginTop: 0 }}>
            <h2>Macro {i}</h2>
            <p className="sub">Sent in order with safe gaps. Assign it to a key with "Macro: Run macro".</p>
            <div className="row">
              <span className="lbl">Length</span>
              <select aria-label={`macro ${i} steps`} value={m.n} onChange={(e) => edit((d) => { d.macros[i].n = Number(e.target.value); })}>
                {Array.from({ length: MACRO_STEPS + 1 }, (_, n) => <option key={n} value={n}>{n} step{n === 1 ? '' : 's'}</option>)}
              </select>
            </div>
            {m.steps.slice(0, m.n).map((s, j) => (
              <div className="row" key={j}><span className="lbl">Step {j + 1}</span>
                <ActionPicker name={`Macro ${i} step ${j + 1}`} value={s} allowMacro={false} onChange={(a) => edit((d) => { d.macros[i].steps[j] = a; })} />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function SettingsTab({ c }: { c: Config }) {
  const edit = useDeck((s) => s.edit);
  return (
    <>
    <div className="card">
      <h2>Settings</h2>
      <p className="sub">Timing and limits. Out-of-range values are highlighted and can't be applied.</p>
      <NumberField label="Hold time" hint="How long to hold a key for its hold action" value={c.holdMs} min={200} max={5000} unit="ms" onChange={(n) => edit((d) => { d.holdMs = n; })} />
      <NumberField label="AC swing duration" hint="Vertical swing pulse length" value={c.swingMs} min={0} max={60000} unit="ms" onChange={(n) => edit((d) => { d.swingMs = n; })} />
      <NumberField label="AC default temperature" value={c.acDefaultTemp} min={16} max={30} unit="°C" onChange={(n) => edit((d) => { d.acDefaultTemp = n; })} />
      <NumberField label="AC minimum" value={c.acMinTemp} min={16} max={30} unit="°C" onChange={(n) => edit((d) => { d.acMinTemp = n; })} />
      <NumberField label="AC maximum" value={c.acMaxTemp} min={16} max={30} unit="°C" onChange={(n) => edit((d) => { d.acMaxTemp = n; })} />
      <NumberField label="Display timeout" hint="0 keeps the screen on" value={c.sleepSec} min={0} max={3600} unit="s" onChange={(n) => edit((d) => { d.sleepSec = n; })} />
      <NumberField label="Screen brightness" hint="OLED contrast; 207 is the factory default" value={c.contrast} min={0} max={255} onChange={(n) => edit((d) => { d.contrast = n; })} />
      <label className="field"><span>Rotate screen 180°<div className="hint">For a different mounting direction</div></span><span><input type="checkbox" checked={c.rotate180 === 1} onChange={(e) => edit((d) => { d.rotate180 = e.target.checked ? 1 : 0; })} /></span></label>
    </div>
    <DeviceNameCard />
    </>
  );
}
