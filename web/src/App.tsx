import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { DeckClient } from './ble/DeckClient';
import { ConfirmHost, askConfirm } from './components/Confirm';
import { DisplayTab } from './components/DisplayTab';
import { FirmwareCard } from './components/FirmwareCard';
import { KeysTab, MacrosTab, SettingsTab } from './components/Editor';
import { Menu } from './components/Menu';
import { useScene } from './display/sceneStore';
import { validateConfig } from './protocol/codec';
import { client, draftDiff, useDeck } from './store';
import { applyTheme, getTheme, nextTheme, type Theme } from './theme';

type Tab = 'keys' | 'macros' | 'display' | 'settings' | 'device' | 'log';
const TABS: Array<[Tab, string]> = [['keys', 'Keys & knob'], ['macros', 'Macros'], ['display', 'Display'], ['settings', 'Settings'], ['device', 'Device'], ['log', 'Log']];
const TARGETS = ['none', 'Fan', 'AC', 'Light'];
const THEME_LABEL: Record<Theme, string> = { auto: 'Theme: follows your system', light: 'Theme: light', dark: 'Theme: dark' };
const THEME_ICON: Record<Theme, string> = { auto: '◐', light: '☀', dark: '☾' };
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) && !(t instanceof HTMLInputElement && ['checkbox', 'radio', 'button'].includes(t.type)));

function Stat({ k, v }: { k: string; v: string }) { return <div className="stat"><div className="k">{k}</div><div className="v">{v}</div></div>; }

function DeviceTab({ connected, onReset }: { connected: boolean; onReset: () => void }) {
  const { state: s, firmware, baseline, busy, refreshConfig, getVersion } = useDeck(useShallow((d) => ({ state: d.state, firmware: d.firmware, baseline: d.baseline, busy: d.busy, refreshConfig: d.refreshConfig, getVersion: d.getVersion })));
  return (
    <>
      <div className="card">
        <h2>Device state</h2>
        {!s ? <p className="sub">Connect to see the device state: appliance states, battery, display and firmware.</p> : (<>
          <p className="sub">Appliance states are what the controller assumes. IR is one-way, so it can't see the real appliances.</p>
          <div className="stats">
            <Stat k="Fan" v={s.fanOn ? `On · speed ${s.fanSpeed}` : 'Off'} />
            <Stat k="Air conditioner" v={s.acOn ? `On · ${s.acTemp} °C` : 'Off'} />
            <Stat k="Light" v={s.lightOn ? 'On' : 'Off'} />
            <Stat k="Knob controls" v={TARGETS[s.target] ?? '-'} />
            <Stat k="Battery" v={`${(s.batteryMv / 1000).toFixed(2)} V · ${s.batteryPct}%`} />
            <Stat k="Display" v={s.displayAsleep ? 'Asleep' : 'Awake'} />
            <Stat k="Config version" v={String(baseline?.version ?? s.configVersion)} />
            <Stat k="Firmware" v={firmware ?? 'unknown'} />
          </div>
        </>)}
      </div>
      <div className="card">
        <h2>Device actions</h2>
        <p className="sub">These talk to the controller directly and need a connection.</p>
        <div className="row">
          <button className="btn" disabled={!connected || busy} onClick={() => void refreshConfig()}>Re-read from device</button>
          <button className="btn" disabled={!connected} onClick={() => void getVersion()}>Check firmware version</button>
          <button className="btn danger" disabled={!connected || busy} onClick={onReset}>Reset to defaults…</button>
        </div>
        {!connected && <p className="small muted">Connect first.</p>}
      </div>
      <FirmwareCard />
    </>
  );
}

function LogTab() {
  const log = useDeck((s) => s.log);
  return <div className="card"><h2>Activity</h2><p className="sub">Latest first.</p><pre className="log" role="log" tabIndex={0} aria-label="activity log">{log.join('\n') || 'No activity yet.'}</pre></div>;
}

export function App() {
  const d = useDeck(useShallow((s) => ({
    status: s.status, statusDetail: s.statusDetail, draft: s.draft, baseline: s.baseline, error: s.error, notice: s.notice, busy: s.busy, firmware: s.firmware,
    battery: s.state?.batteryPct ?? null, canUndo: s.past.length > 0, canRedo: s.future.length > 0,
    connect: s.connect, disconnect: s.disconnect, autoConnect: s.autoConnect, dismiss: s.dismiss, apply: s.apply, revertDraft: s.revertDraft, resetDevice: s.resetDevice,
    refreshConfig: s.refreshConfig, exportJson: s.exportJson, importJson: s.importJson, undo: s.undo, redo: s.redo,
  })));
  const [tab, setTab] = useState<Tab>('keys');
  const [theme, setTheme] = useState<Theme>(getTheme);
  const fileRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const supported = DeckClient.isSupported();
  const connected = d.status === 'connected';
  const working = d.status === 'connecting' || d.status === 'reconnecting';
  const changes = draftDiff(d.baseline, d.draft);
  const problem = d.draft ? validateConfig(d.draft) : null;
  const [showDiff, setShowDiff] = useState(false);
  const displayDirty = useScene((s) => JSON.stringify(s.scene) !== JSON.stringify(s.saved));
  const unsaved = changes.length > 0;               // the display layout is also kept in this browser, so only key/knob/settings edits need the leave-page guard
  const lost = d.status === 'disconnected' && !!d.statusDetail?.startsWith('connection lost');
  const editorTab = tab === 'keys' || tab === 'macros' || tab === 'settings';

  useEffect(() => {                                   // the sticky "unapplied changes" bar sits right under the (wrapping) header
    const h = document.querySelector('header.header'); if (!h || typeof ResizeObserver === 'undefined') return;
    const set = () => document.documentElement.style.setProperty('--header-h', `${Math.round(h.getBoundingClientRect().height)}px`);
    set(); const ro = new ResizeObserver(set); ro.observe(h); return () => ro.disconnect();
  }, []);
  useEffect(() => { void d.autoConnect(); }, []);     // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {                                   // success notices fade away; errors stay until dismissed
    if (!d.notice) return;
    const t = setTimeout(() => d.dismiss(), 6000);
    return () => clearTimeout(t);
  }, [d.notice]);                                      // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { document.title = `${unsaved ? '• ' : ''}remotwa${connected ? ' – connected' : ''}`; }, [unsaved, connected]);
  useEffect(() => {                                   // leaving or reloading the page would lose the edits
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
  useEffect(() => {                                   // Ctrl/Cmd+Z, Ctrl+Shift+Z / Ctrl+Y for key, macro and settings edits (never while typing in a field)
    if (!editorTab) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); d.undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); d.redo(); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [editorTab, d.undo, d.redo]);

  const doExport = () => {
    const json = d.exportJson(); if (!json) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'remotwa-config.json'; a.click(); URL.revokeObjectURL(a.href);
  };
  const doImport = async (f: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!f) return;
    if (changes.length > 0 && !(await askConfirm({ title: 'Replace your unapplied changes?', body: `Importing "${f.name}" replaces the ${changes.length} change${changes.length === 1 ? '' : 's'} you have not applied yet. Undo brings them back.`, confirmLabel: 'Import' }))) return;
    d.importJson(await f.text());
  };
  const doReset = async () => {
    if (await askConfirm({ title: 'Reset the device to defaults?', body: 'This replaces the key, knob, macro and settings configuration on the controller with the factory defaults and saves it there straight away. Your display layout is not affected. This cannot be undone.', confirmLabel: 'Reset device', danger: true })) void d.resetDevice();
  };
  const doRevert = async () => {
    if (await askConfirm({ title: 'Discard your changes?', body: `This throws away ${changes.length} unapplied change${changes.length === 1 ? '' : 's'} and goes back to what is on the device. You can bring them back with Undo.`, confirmLabel: 'Discard changes', danger: true })) d.revertDraft();
  };
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const n = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (n < 0) return; e.preventDefault(); setTab(TABS[n][0]); tabRefs.current[TABS[n][0]]?.focus();
  };

  const chipText = d.status === 'connected' ? 'Connected' : d.status === 'connecting' ? 'Connecting…' : d.status === 'reconnecting' ? 'Reconnecting…' : lost ? 'Connection lost' : d.error ? 'Error' : 'Not connected';
  const chipClass = d.status === 'disconnected' && (lost || d.error) ? 'error' : d.status;

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <header className="header">
        <div className="brand"><img src="/favicon-32.png" width="22" height="22" alt="" style={{ verticalAlign: '-5px', marginRight: 8, borderRadius: 5 }} />remotwa <small>configurator v{__APP_VERSION__}</small></div>
        <div className="conn" aria-label="connection">
          <span className={`status-chip ${chipClass}`} role="status" aria-live="polite"><span className="dot" aria-hidden="true" />{chipText}</span>
          {connected && (
            <span className="conn-info small muted">
              {client.deviceName ?? 'remotwa'}{d.firmware ? ` · fw ${d.firmware.replace(/^firmware\s*/i, '')}` : ''}{d.battery !== null ? ` · battery ${d.battery}%` : ''}
            </span>
          )}
        </div>
        {connected
          ? <button className="btn" onClick={d.disconnect}>Disconnect</button>
          : <button className="btn primary" onClick={() => void d.connect()} disabled={!supported || working} aria-busy={working}>{working ? 'Connecting…' : 'Connect'}</button>}
        <button className="btn icon" onClick={() => { const t = nextTheme(theme); applyTheme(t); setTheme(t); }} aria-label={THEME_LABEL[theme]} title={`${THEME_LABEL[theme]} (click to change)`}><span aria-hidden="true">{THEME_ICON[theme]}</span></button>
        <Menu label="More">
          <button className="btn" role="menuitem" onClick={() => void d.refreshConfig()} disabled={!connected || d.busy}>Re-read from device</button>
          <button className="btn" role="menuitem" onClick={doExport} disabled={!d.draft}>Export JSON</button>
          <button className="btn" role="menuitem" onClick={() => fileRef.current?.click()}>Import JSON</button>
          <button className="btn danger" role="menuitem" onClick={() => void doReset()} disabled={!connected || d.busy}>Reset device to defaults…</button>
        </Menu>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void doImport(e.target.files?.[0])} aria-label="import a configuration file" />
      </header>

      {!supported && (
        <div className="banner error" role="alert">
          <span><b>This browser can't talk to the board.</b> Open <code>http://localhost:5173</code> in <b>Chrome</b> or <b>Edge</b> on your computer (or use the remotwa tray app). Safari, Firefox and phones don't support WebHID. You can still edit the display and export a configuration here.</span>
        </div>
      )}
      {lost && (
        <div className="banner error" role="alert">
          <span><b>Connection lost.</b> The controller stopped answering (switched off, out of range or asleep). Your unapplied edits are kept.</span>
          <button className="btn primary" onClick={() => void d.connect()}>Reconnect</button>
        </div>
      )}
      {d.status === 'reconnecting' && <div className="banner" role="status"><span><b>Reconnecting…</b> {d.statusDetail}. Your edits are kept.</span></div>}
      {d.statusDetail && d.status === 'disconnected' && !lost && <p className="note" role="status">{d.statusDetail}</p>}

      <div className="tabbar">
        <div className="tabs" role="tablist" aria-label="Sections">
          {TABS.map(([id, label], i) => (
            <button key={id} id={`tab-${id}`} ref={(el) => { tabRefs.current[id] = el; }} role="tab" className="tab" aria-selected={tab === id} aria-controls="main" tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)} onKeyDown={(e) => onTabKey(e, i)}>
              {label}{id === 'display' && displayDirty && <span className="unsaved-dot" title="Unsaved display changes" aria-label="unsaved changes" />}
            </button>
          ))}
        </div>
        <div className="tabbar-right">
          {editorTab && d.draft && (
            <div className="undo-redo" role="group" aria-label="Undo and redo">
              <button className="btn icon" onClick={d.undo} disabled={!d.canUndo} aria-label="Undo" title="Undo (Ctrl+Z)"><span aria-hidden="true">↶</span></button>
              <button className="btn icon" onClick={d.redo} disabled={!d.canRedo} aria-label="Redo" title="Redo (Ctrl+Y)"><span aria-hidden="true">↷</span></button>
            </div>
          )}
          {d.draft && changes.length > 0 && (
            <div className="changes-inline" role="region" aria-label="Unapplied changes">
              <span className="title"><span className="unsaved-dot" aria-hidden="true" />{changes.length} unapplied change{changes.length === 1 ? '' : 's'}</span>
              <button className="btn ghost" onClick={() => setShowDiff(!showDiff)} aria-expanded={showDiff}>{showDiff ? 'Hide' : 'Review'}</button>
              <button className="btn" onClick={() => void doRevert()}>Revert</button>
              <button className="btn primary" onClick={() => void d.apply()} disabled={!connected || d.busy || !!problem} aria-busy={d.busy}
                title={!connected ? 'Connect to apply these changes' : problem ? `Can't apply: ${problem}` : undefined}>{d.busy ? 'Applying…' : 'Apply to device'}</button>
            </div>
          )}
        </div>
        {d.draft && changes.length > 0 && (showDiff || problem || !connected) && (
          <div className="changes-panel" role="region" aria-label="Review changes">
            {showDiff && <ul>{changes.map((c) => <li key={c}>{c}</li>)}</ul>}
            {problem && <div className="problem" role="alert">Can't apply: {problem}</div>}
            {!connected && !problem && <div className="small muted">Connect to apply these changes.</div>}
          </div>
        )}
      </div>

      <main id="main" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {editorTab && !d.draft && (
          <div className="card empty">
            <h2>Connect your remotwa</h2>
            <p>Turn the controller on and pair it in Windows (Settings, Bluetooth &amp; devices), then connect to read its configuration. It uses the same Bluetooth link as the keyboard. Everything stays on this computer.</p>
            <button className="btn primary" onClick={() => void d.connect()} disabled={!supported || working} aria-busy={working}>{working ? 'Connecting…' : 'Connect'}</button>
            <details className="how">
              <summary>What happens when I click Connect?</summary>
              <ol>
                <li>Your browser shows the HID devices Windows can see. Pick the entry named <b>Unknown Device (303A:8001)</b> (that is the remotwa; Windows gives Bluetooth HID devices no name) and press <b>Connect</b>.</li>
                <li>Browsers require this click the first time. After that the page finds the board by itself every time it opens, and when the board comes back after being off.</li>
                <li>Not in the list? Check the board is on and paired in Windows Settings, Bluetooth &amp; devices (type the 6-digit code shown on the board's screen). If it is listed there but not here, remove it, switch the board off and on, and pair it again.</li>
              </ol>
            </details>
          </div>
        )}
        {d.draft && tab === 'keys' && <KeysTab c={d.draft} />}
        {d.draft && tab === 'macros' && <MacrosTab c={d.draft} />}
        {d.draft && tab === 'settings' && <SettingsTab c={d.draft} />}
        {tab === 'display' && <DisplayTab />}
        {tab === 'device' && <DeviceTab connected={connected} onReset={() => void doReset()} />}
        {tab === 'log' && <LogTab />}
      </main>

      <div className="toasts" aria-live="polite">
        {d.error && <div className="toast error" role="alert"><span>{d.error}</span><button className="btn ghost icon" onClick={d.dismiss} aria-label="Dismiss message">✕</button></div>}
        {d.notice && <div className="toast ok" role="status"><span>{d.notice}</span><button className="btn ghost icon" onClick={d.dismiss} aria-label="Dismiss message">✕</button></div>}
      </div>
      <ConfirmHost />
    </div>
  );
}
