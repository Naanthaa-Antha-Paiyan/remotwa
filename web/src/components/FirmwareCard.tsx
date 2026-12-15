// Firmware update over Bluetooth: pick a firmware file, it is checked here, sent in pieces, checked again by the board, then installed.
import { useCallback, useEffect, useState } from 'react';
import { client, useDeck } from '../store';
import { Command } from '../protocol/ids';
import { checkImage, compareVersions, type ImageCheck } from '../firmware/image';
import { askConfirm } from './Confirm';

const STATUS: Record<number, string> = {
  1: 'the file was damaged on the way (checksum did not match)', 2: 'pieces arrived out of order', 3: 'the file is too big for the board',
  4: 'the board did not accept it as valid firmware', 5: 'the board could not write to its flash', 0xff: 'this firmware cannot be updated over Bluetooth yet',
};

export function FirmwareCard() {
  const connected = useDeck((s) => s.status) === 'connected';
  const fw = useDeck((s) => s.firmware);
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array; check: ImageCheck } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const can = connected && fw !== null && compareVersions(fw, '1.2.0') >= 0;
  // The version is asked for once when connecting; if that single request is missed, ask again here (a few tries), then offer a button.
  const [reading, setReading] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [lastErr, setLastErr] = useState<string | null>(null);
  const readVersion = useCallback(async () => {
    setReading(true); setGaveUp(false); setLastErr(null);
    let err: string | null = null;
    for (let i = 0; i < 3 && useDeck.getState().firmware === null && useDeck.getState().status === 'connected'; i++) {
      try { const st = await client.command(Command.Version); err = st === 0 ? 'the board acknowledged the request but sent no version' : `the board answered with status ${st}`; }
      catch (e) { err = e instanceof Error ? e.message : String(e); }
      if (useDeck.getState().firmware === null) await new Promise((r) => setTimeout(r, 800));
    }
    setReading(false); setLastErr(useDeck.getState().firmware === null ? err : null); setGaveUp(useDeck.getState().firmware === null);
  }, []);
  useEffect(() => { if (connected && fw === null) void readVersion(); }, [connected, fw, readVersion]);

  const pick = async (f: File | undefined) => {
    if (!f) return; setMsg(null);
    const bytes = new Uint8Array(await f.arrayBuffer()); setFile({ name: f.name, bytes, check: checkImage(bytes) });
  };
  const install = async () => {
    if (!file?.check.ok) return;
    const same = fw && file.check.version && compareVersions(file.check.version, fw) === 0, older = fw && file.check.version && compareVersions(file.check.version, fw) < 0;
    const go = await askConfirm({
      title: `Install firmware ${file.check.version}?`,
      body: `${older ? 'This is OLDER than the one on the board (' + fw + '). ' : same ? 'The board already runs this version. ' : ''}It takes about a minute. Keep the board powered and in range and keep this page open; the board shows the progress and restarts by itself. Your settings are kept. If the transfer is interrupted, the board keeps its current firmware.`,
      confirmLabel: 'Install', danger: !!older,
    });
    if (!go) return;
    setMsg(null); setBusy('Sending… 0%');
    try {
      const st = await client.uploadFirmware(file.bytes, (a, t) => setBusy(`Sending… ${Math.round((a / t) * 100)}%`));
      if (st !== 0) throw new Error(STATUS[st] ?? `status ${st}`);
      setMsg({ ok: true, text: `Installed. The board is restarting into firmware ${file.check.version}. Wait about 10 seconds, then press Connect again.` });
      setFile(null);
    } catch (e) { setMsg({ ok: false, text: `Update failed: ${e instanceof Error ? e.message : String(e)}. The board keeps its current firmware.` }); } finally { setBusy(null); }
  };

  return (
    <div className="card">
      <h2>Firmware update</h2>
      <p className="sub">Install new firmware over Bluetooth, no USB cable needed. The board checks the file and only switches to it when everything is correct.</p>
      {!connected ? <p className="small muted">Connect to the board to update it.</p>
        : fw === null ? (gaveUp && !reading
          ? <div className="row"><p className="small warn-text">The board did not report its firmware version. It may be running an older firmware, or the link was busy.{lastErr && <> <span className="muted">Last error: {lastErr}.</span></>}</p><button className="btn" onClick={() => void readVersion()}>Try again</button></div>
          : <p className="small muted" role="status">Reading the firmware version…</p>)
        : !can ? <p className="small warn-text">Firmware {fw} cannot be updated from here. Flash version 1.2.0 or newer once with the USB cable (steps in the README); after that updates are wireless.</p> : (
          <>
            <p className="small">On the board: <b>{fw}</b></p>
            <div className="row">
              <label className="btn">Choose firmware file (.bin)<input type="file" accept=".bin,application/octet-stream" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
              <button className="btn primary" disabled={!file?.check.ok || !!busy} onClick={() => void install()}>Install</button>
            </div>
            {file && (file.check.ok
              ? <p className="small">{file.name}: firmware <b>{file.check.version}</b> · {(file.check.size / 1024).toFixed(0)} KB · looks valid</p>
              : <p className="small danger-text" role="alert">{file.name}: {file.check.problem}</p>)}
            <p className="small muted">Use the file named <code>remotwa-x.y.z.bin</code> from <code>firmware/releases</code> (or <code>desk_controller.ino.bin</code> from a build).</p>
          </>
        )}
      {busy && <p className="small" role="status">{busy}</p>}
      {msg && <p className={`small ${msg.ok ? '' : 'danger-text'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </div>
  );
}
