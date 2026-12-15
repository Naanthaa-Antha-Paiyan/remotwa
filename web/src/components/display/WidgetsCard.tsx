// Widgets: choose what the "Cycle my widgets" key steps through, set clock options and the five prayer times, set the board's clock, try a widget.
import { useState } from 'react';
import { client, useDeck } from '../../store';
import { PRAYER_NAMES, PRAYER_OFF, WIDGETS } from '../../protocol/ids';

const DEFAULT_PRAYERS = [5 * 60, 12 * 60 + 30, 15 * 60 + 45, 18 * 60 + 15, 19 * 60 + 45];
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fromTime = (s: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s); return m ? Math.min(1439, Number(m[1]) * 60 + Number(m[2])) : null; };

export function WidgetsCard() {
  const draft = useDeck((s) => s.draft); const edit = useDeck((s) => s.edit); const connected = useDeck((s) => s.status) === 'connected';
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const [over, setOver] = useState<number | null>(null);
  const move = (from: number, to: number) => edit((d) => { const [w] = d.widgets.splice(from, 1); d.widgets.splice(to, 0, w); });
  const run = async (what: string, f: () => Promise<number>) => {
    try { const s = await f(); setMsg(s === 0 ? { ok: true, text: `${what}: done.` } : { ok: false, text: s === 0xff ? `${what}: this firmware is too old (needs 0.6.0 or newer).` : `${what}: the board answered ${s}.` }); }
    catch (e) { setMsg({ ok: false, text: `${what}: ${e instanceof Error ? e.message : String(e)}` }); }
  };
  return (
    <div className="card widgets">
      <h3>Widgets</h3>
      <p className="small muted">Full-screen info views you can bring up with a key: clock and date, a countdown timer, the next prayer, connection and system info. Give a key the action <b>Widgets (OLED)</b> in <b>Keys &amp; knob</b>. Any other key press on the board returns to the normal screen.</p>
      <p className="small muted"><b>Timer:</b> when the timer widget is showing, <b>turn the knob</b> to set the minutes (1-9 by 1, then 5, then 15 at a time up to 180) and <b>push the knob</b> to start, pause or resume. A key set to “Countdown timer” can start it directly with a fixed length.</p>
      {!draft ? <p className="small warn-text">Connect to the board to change widget settings.</p> : (
        <>
          <div className="opt">
            <b>My widgets (what the cycle key steps through)</b>
            <ol className="slots" aria-label="widget order">
              {[0, 1, 2].map((i) => (
                <li key={i} className={`slot${over === i ? ' over' : ''}`} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDragLeave={() => setOver(null)}
                  onDrop={(e) => { e.preventDefault(); setOver(null); const from = Number(e.dataTransfer.getData('text/plain')); if (Number.isInteger(from) && from !== i) move(from, i); }}>
                  <span className="grip" aria-hidden="true" title="Drag to reorder">⠿</span>
                  <label className="slot-n">Slot {i + 1}
                    <select value={draft.widgets[i]} onChange={(e) => edit((d) => { d.widgets[i] = Number(e.target.value); })}>
                      <option value={0}>empty</option>{WIDGETS.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select></label>
                  <button className="btn icon" aria-label={`Move slot ${i + 1} up`} title="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}>↑</button>
                  <button className="btn icon" aria-label={`Move slot ${i + 1} down`} title="Move down" disabled={i === 2} onClick={() => move(i, i + 1)}>↓</button>
                </li>))}
            </ol>
            <div className="small muted">Each press of a key set to “Cycle my widgets” shows the next one, then goes back to the normal screen. Drag a slot, or use the arrow buttons, to change the order.</div>
          </div>
          <div className="opt">
            <b>Clock</b>
            <label><input type="checkbox" checked={draft.clock24 === 1} onChange={(e) => edit((d) => { d.clock24 = e.target.checked ? 1 : 0; })} /> 24-hour time</label>
            <label><input type="checkbox" checked={draft.clockSeconds === 1} onChange={(e) => edit((d) => { d.clockSeconds = e.target.checked ? 1 : 0; })} /> Show seconds</label>
            <div className="row">
              <button className="btn" disabled={!connected} onClick={() => run('Set the clock', () => client.setClock())}>Set the board's clock now</button>
              <span className="small muted">{connected ? 'The app also does this every time it connects. The board forgets the time when it loses power.' : 'Connect first.'}</span>
            </div>
          </div>
          <div className="opt">
            <b>Prayer times</b>
            <div className="small muted">Type the times from your local timetable. They repeat every day, so update them when they shift. The board has no internet.</div>
            {PRAYER_NAMES.map((n, i) => {
              const on = draft.prayers[i] !== PRAYER_OFF;
              return (
                <div className="row" key={n}>
                  <label style={{ width: 120 }}><input type="checkbox" checked={on} onChange={(e) => edit((d) => { d.prayers[i] = e.target.checked ? DEFAULT_PRAYERS[i] : PRAYER_OFF; })} /> {n}</label>
                  <input type="time" aria-label={`${n} time`} disabled={!on} value={on ? toTime(draft.prayers[i]) : ''} onChange={(e) => { const m = fromTime(e.target.value); if (m !== null) edit((d) => { d.prayers[i] = m; }); }} />
                </div>);
            })}
          </div>
          <div className="opt">
            <b>Try one on the board</b>
            <div className="row">{WIDGETS.map((w) => <button key={w.id} className="btn" disabled={!connected} title={w.hint} onClick={() => run(`Show ${w.name}`, () => client.previewWidget(w.id))}>{w.name}</button>)}</div>
            <div className="small muted">Shows it for 20 s (a key press on the board ends it). Settings above only reach the board after you press Apply at the top.</div>
          </div>
        </>
      )}
      {msg && <p className={`small ${msg.ok ? '' : 'danger-text'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}
