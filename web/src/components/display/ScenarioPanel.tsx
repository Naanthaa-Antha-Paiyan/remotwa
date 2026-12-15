import { SCENARIO_PRESETS, useScene } from '../../display/sceneStore';
import { useDeck } from '../../store';

export function ScenarioPanel() {
  const sc = useScene((s) => s.scenario); const set = useScene((s) => s.setScenario);
  const device = useDeck((s) => s.state);
  const live = () => { if (device) set({ fanOn: !!device.fanOn, fanSpeed: device.fanSpeed, acOn: !!device.acOn, acTemp: device.acTemp, lightOn: !!device.lightOn, target: device.target, battery: device.batteryPct, usb: device.batteryMv < 2500 }); };
  return (
    <details className="card scenario" open>
      <summary><b>Sample values</b> <span className="muted small">what the preview pretends the room looks like</span></summary>
      <div className="row">{SCENARIO_PRESETS.map(([n, p]) => <button key={n} className="btn" onClick={() => set(p)}>{n}</button>)}
        <button className="btn" disabled={!device} onClick={live} title="Copy the board's current state into the sample values">Use the board's values</button></div>
      <div className="scn-grid">
        <label><input type="checkbox" checked={sc.fanOn} onChange={(e) => set({ fanOn: e.target.checked })} /> Fan on</label>
        <label>speed <input type="number" min={1} max={5} value={sc.fanSpeed} onChange={(e) => set({ fanSpeed: Math.max(1, Math.min(5, Math.round(Number(e.target.value)) || 1)) })} /></label>
        <label><input type="checkbox" checked={sc.acOn} onChange={(e) => set({ acOn: e.target.checked })} /> AC on</label>
        <label>temp <input type="number" min={16} max={30} value={sc.acTemp} onChange={(e) => set({ acTemp: Math.max(16, Math.min(30, Math.round(Number(e.target.value)) || 16)) })} /></label>
        <label><input type="checkbox" checked={sc.lightOn} onChange={(e) => set({ lightOn: e.target.checked })} /> Light on</label>
        <label>knob controls <select value={sc.target} onChange={(e) => set({ target: Number(e.target.value) })}><option value={0}>nothing</option><option value={1}>fan</option><option value={2}>AC</option><option value={3}>light</option></select></label>
        <label>battery <input type="range" min={0} max={100} value={sc.battery} onChange={(e) => set({ battery: Number(e.target.value) })} /> {sc.battery}%</label>
        <label><input type="checkbox" checked={sc.usb} onChange={(e) => set({ usb: e.target.checked })} /> USB power (no battery)</label>
        <label><input type="checkbox" checked={sc.banner} onChange={(e) => set({ banner: e.target.checked })} /> Button just pressed</label>
        <label>last action <input type="text" value={sc.last} maxLength={24} onChange={(e) => set({ last: e.target.value })} /></label>
        <label><input type="checkbox" checked={sc.ble} onChange={(e) => set({ ble: e.target.checked })} /> Bluetooth connected</label>
        <label><input type="checkbox" checked={sc.pc} onChange={(e) => set({ pc: e.target.checked })} /> PC keyboard connected</label>
      </div>
    </details>
  );
}
