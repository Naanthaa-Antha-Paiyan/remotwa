import { describe, expect, it } from 'vitest';
import { startDesktopBridge, type BridgeClient, type BridgeWindow } from './desktopBridge';
import type { ConnectionStatus } from './ble/DeckClient';

function fake() {
  const listeners = new Set<(s: ConnectionStatus) => void>(); let sets = 0;
  const c: BridgeClient = { status: 'disconnected', fwVersion: null, onStatus: (f) => { listeners.add(f); return () => listeners.delete(f); }, setClock: async () => { sets++; return 0; } };
  const set = (s: ConnectionStatus) => { c.status = s; listeners.forEach((f) => f(s)); };
  return { c, set, sets: () => sets };
}
describe('desktop bridge', () => {
  it('reports waiting, then connected with the clock time, and exposes a sync handle', async () => {
    const f = fake(); const seen: string[] = []; const win: BridgeWindow = { remotwaDesktop: { status: (s, t) => seen.push(`${s}: ${t}`) } };
    const stop = startDesktopBridge(f.c, win, 1e9);
    expect(seen[0]).toMatch(/^waiting: waiting for the remote/);
    f.set('connected'); f.c.fwVersion = '1.2.0';
    expect(win.remotwaAgent!.status().text).toMatch(/connected \(fw 1\.2\.0\), clock not set yet/);
    expect(await f.c.setClock()).toBe(0);                                    // the app sets the clock itself on connect
    expect(seen[seen.length - 1]).toMatch(/^connected: connected \(fw 1\.2\.0\), clock set \d/);
    expect(await win.remotwaAgent!.syncClock()).toBe(true); expect(f.sets()).toBe(2);
    f.set('disconnected'); expect(await win.remotwaAgent!.syncClock()).toBe(false); expect(f.sets()).toBe(2);
    expect(seen[seen.length - 1]).toMatch(/^waiting/);
    stop();
  });
  it('resyncs the clock on a timer while connected and works without the tray present', async () => {
    const f = fake(); const win: BridgeWindow = {}; f.set('connected');
    const stop = startDesktopBridge(f.c, win, 15);
    await new Promise((r) => setTimeout(r, 60)); stop();
    expect(f.sets()).toBeGreaterThanOrEqual(2);
  });
});
