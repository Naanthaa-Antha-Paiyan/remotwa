// The Bluetooth name the board advertises. Stored on the board; used after its next restart.
import { useState } from 'react';
import { client, useDeck } from '../store';

export function DeviceNameCard() {
  const connected = useDeck((s) => s.status) === 'connected';
  const fw = useDeck((s) => s.firmware);
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const current = client.deviceName ?? 'remotwa';
  const [maj, min] = (fw ?? '0.0.0').split('.').map(Number); const supported = !fw || maj > 0 || min >= 7;
  const bad = name.length > 16 || /[^\x20-\x7e]/.test(name);
  const save = async (value: string) => {
    setBusy(true); setMsg(null);
    try {
      const st = await client.setDeviceName(value);
      setMsg(st === 0 ? { ok: true, text: value.trim() ? `Saved "${value.trim()}". Switch the board off and on to use it; then remove the old entry in Windows Bluetooth settings if it still shows the old name.` : 'Name reset to "remotwa". Switch the board off and on to use it.' }
        : { ok: false, text: st === 0xff ? 'This firmware is too old to change the name (needs 0.7.0 or newer).' : st === 4 ? 'The board did not accept that name (1-16 plain characters, no space at the start or end).' : `The board could not save the name (status ${st}).` });
      if (st === 0) setName('');
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <h2>Bluetooth name</h2>
      <p className="sub">The name the board shows to your computer and phone. It is stored on the board and takes effect after the board restarts.</p>
      {!connected ? <p className="small muted">Connect to change the name.</p> : !supported ? <p className="small warn-text">This firmware ({fw}) cannot change its name. Flash 0.7.0 or newer.</p> : (
        <>
          <p className="small">Current name: <b>{current}</b></p>
          <div className="row">
            <label className="field-inline">New name <input type="text" value={name} maxLength={24} placeholder="e.g. Desk remote" className={bad ? 'invalid' : ''} onChange={(e) => setName(e.target.value)} aria-describedby="name-hint" /></label>
            <button className="btn primary" disabled={busy || !name.trim() || bad} onClick={() => void save(name)}>Save name</button>
            <button className="btn" disabled={busy} onClick={() => void save('')}>Reset to "remotwa"</button>
          </div>
          <p id="name-hint" className={`small ${bad ? 'danger-text' : 'muted'}`}>{bad ? 'Use 1-16 plain characters (letters, digits, spaces, punctuation).' : `${name.length}/16 characters`}</p>
        </>
      )}
      {msg && <p className={`small ${msg.ok ? '' : 'danger-text'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}
