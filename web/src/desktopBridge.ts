// Glue for the remotwa tray app (desktop/), harmless in a normal browser: keeps the board's clock right, tells the tray what is going on,
// and gives the tray a handle to ask for a clock sync (after the PC wakes from sleep, or from the tray menu).
import type { ConnectionStatus } from './ble/DeckClient';

export interface BridgeClient {
  status: ConnectionStatus; fwVersion: string | null;
  onStatus(fn: (s: ConnectionStatus, detail?: string) => void): () => void;
  setClock(now?: Date): Promise<number>;
  sendData?(payload: ArrayLike<number>): Promise<void>;
}
export interface BridgeWindow {
  remotwaDesktop?: { status(state: string, text: string): void };
  remotwaAgent?: { syncClock(): Promise<boolean>; status(): { state: string; text: string }; sendData(payload: number[]): Promise<boolean> };
}
export const CLOCK_RESYNC_MS = 30 * 60 * 1000;

const hhmm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function startDesktopBridge(client: BridgeClient, win: BridgeWindow = window as unknown as BridgeWindow, resyncMs = CLOCK_RESYNC_MS): () => void {
  let lastSync: Date | null = null;
  const current = () => client.status === 'connected'
    ? { state: 'connected', text: `connected${client.fwVersion ? ` (fw ${client.fwVersion})` : ''}, clock ${lastSync ? 'set ' + hhmm(lastSync) : 'not set yet'}` }
    : { state: client.status === 'connecting' ? 'starting' : 'waiting', text: 'waiting for the remote (is it on and paired?)' };
  const push = () => { const s = current(); win.remotwaDesktop?.status(s.state, s.text); };

  const realSetClock = client.setClock.bind(client);
  client.setClock = async (now?: Date) => { const st = await realSetClock(now); if (st === 0) { lastSync = new Date(); push(); } return st; };
  const syncClock = async () => { if (client.status !== 'connected') return false; try { return (await client.setClock()) === 0; } catch { return false; } };

  const offStatus = client.onStatus(() => { if (client.status !== 'connected') lastSync = null; push(); });
  const sendData = async (payload: number[]) => { if (client.status !== 'connected' || !client.sendData) return false; try { await client.sendData(payload); return true; } catch { return false; } };
  win.remotwaAgent = { syncClock, status: current, sendData };
  const timer = setInterval(() => { void syncClock(); }, resyncMs);
  push();
  return () => { offStatus(); clearInterval(timer); client.setClock = realSetClock; };
}
