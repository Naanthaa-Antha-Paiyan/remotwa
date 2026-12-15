// YouTube widget settings. The numbers are fetched by the Windows tray app (the API key stays on this PC, encrypted by Windows), so this card only works inside it.
import { useEffect, useState } from 'react';

interface YtState { at: number; ok: boolean; error: string; result: { subs: number; views: number; likes: number; title: string } | null }
interface YtInfo { channel: string; hasKey: boolean; encryptionOk: boolean; state: YtState }
interface YtApi { get(): Promise<YtInfo>; save(v: { channel: string; apiKey?: string | null }): Promise<YtState | { ok: false; error: string }>; refresh(): Promise<YtState> }
export const desktopYoutube = (): YtApi | null => (typeof window !== 'undefined' ? (window as unknown as { remotwaDesktop?: { youtube?: YtApi } }).remotwaDesktop?.youtube ?? null : null);
const fmt = (n: number) => n.toLocaleString();

export function YoutubeCard() {
  const api = desktopYoutube();
  const [info, setInfo] = useState<YtInfo | null>(null); const [channel, setChannel] = useState(''); const [key, setKey] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { if (api) void api.get().then((i) => { setInfo(i); setChannel(i.channel); }); }, [api]);
  const describe = (s: { ok: boolean; error?: string; result?: YtState['result'] }) => s.ok && s.result ? { ok: true, text: `Works: ${fmt(s.result.subs)} subscribers; last video "${s.result.title}" ${fmt(s.result.views)} views, ${fmt(s.result.likes)} likes. It is sent to the board now and every 10 minutes.` } : { ok: false, text: s.error || 'Could not read the channel.' };
  const run = async (f: () => Promise<YtState | { ok: false; error: string }>) => { setBusy(true); try { setMsg(describe(await f())); setInfo(await api!.get()); setKey(''); } finally { setBusy(false); } };
  return (
    <div className="card youtube">
      <h3>YouTube and PC stats widgets</h3>
      {!api ? (
        <p className="small muted">The <b>PC stats</b> and <b>YouTube</b> widgets get their numbers from the remotwa Windows app, which has to be running on your PC (it sends the numbers to the board over the same Bluetooth link). This page is not running inside it, so there is nothing to set here.</p>
      ) : (
        <>
          <p className="small muted"><b>PC stats</b> needs no setup: CPU, memory and disk of this PC are sent every 3 seconds. <b>YouTube</b> shows your subscribers and the views and likes of your latest upload; it needs a free YouTube Data API key (Google Cloud console: create a project, enable "YouTube Data API v3", create an API key). The key is stored on this PC only, encrypted by Windows, and used only to ask YouTube for your channel's public numbers.</p>
          <div className="field"><label htmlFor="yt-channel">Channel (handle like @mychannel, or the channel ID starting with UC)</label><input id="yt-channel" type="text" value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="@mychannel" autoComplete="off" /></div>
          <div className="field"><label htmlFor="yt-key">API key {info?.hasKey ? '(saved: leave empty to keep it)' : ''}</label><input id="yt-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={info?.hasKey ? '••••••••' : 'paste the key'} autoComplete="off" /></div>
          <div className="row">
            <button className="btn primary" disabled={busy || !channel.trim() || (!key.trim() && !info?.hasKey)} onClick={() => run(() => api.save({ channel, apiKey: key.trim() || undefined }))}>{busy ? 'Checking…' : 'Save and test'}</button>
            <button className="btn" disabled={busy || !info?.hasKey} onClick={() => run(() => api.refresh())}>Refresh now</button>
            <button className="btn" disabled={busy || !info?.hasKey} onClick={() => run(() => api.save({ channel, apiKey: null }))}>Forget the key</button>
          </div>
          {info && !info.encryptionOk && <p className="small danger-text" role="alert">Windows cannot protect secrets on this account, so the key cannot be saved.</p>}
          {!msg && info?.state.at ? <p className={`small ${info.state.ok ? '' : 'danger-text'}`}>{describe(info.state).text}</p> : null}
          {msg && <p className={`small ${msg.ok ? '' : 'danger-text'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        </>
      )}
    </div>
  );
}
