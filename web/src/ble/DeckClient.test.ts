import { describe, expect, it } from 'vitest';
import { crc32 } from '../firmware/image';
import { DeckClient, PAIRING_HINT, looksLikePairingError } from './DeckClient';
import { decodeConfig, encodeConfig, fromHex, toHex } from '../protocol/codec';
import { ANIM_UUID, Command, CONFIG_UUID, COMMAND_UUID, DISPLAY_UUID, EVENTS_UUID, SERVICE_UUID, STATE_UUID } from '../protocol/ids';

const GOLDEN = '0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914';

// A fake GATT device that behaves like the firmware: assembles chunked writes, answers with events.
class FakeChar extends EventTarget {
  value: DataView | undefined;
  writes: Uint8Array[] = [];
  constructor(public uuid: string, private onWrite?: (b: Uint8Array, c: FakeChar) => void) { super(); }
  async readValue() { return this.value!; }
  async writeValueWithResponse(b: Uint8Array) { this.writes.push(b.slice()); this.onWrite?.(b, this); }
  async startNotifications() { return this; }
  notify(bytes: number[]) { this.value = new DataView(Uint8Array.from(bytes).buffer); this.dispatchEvent(new Event('characteristicvaluechanged')); }
}

function makeFake(opts: { dropFirstConnects?: number } = {}) {
  let assembled: number[] = []; let connected = false; let failConnects = opts.dropFirstConnects ?? 0;
  const ev = new FakeChar(EVENTS_UUID);
  const state = new FakeChar(STATE_UUID);
  const cfg = new FakeChar(CONFIG_UUID, (b) => {
    if (b[0] === 0) assembled = [];
    assembled.push(...b.subarray(2));
    if (b[0] === b[1] - 1) ev.notify([0x10, assembled.length === 361 ? 0 : 6, 1]);
  });
  cfg.value = new DataView(fromHex(GOLDEN).buffer);
  state.value = new DataView(Uint8Array.from([0, 2, 0, 27, 0, 0, 90, 0x10, 0x0f, 0, 1, 0]).buffer);
  const disp = new FakeChar(DISPLAY_UUID, (b) => { if (b[0] === b[1] - 1) ev.notify([0x13, 0]); });
  const cmd = new FakeChar(COMMAND_UUID, (b) => {
    ev.notify([0x11, b[0], 0]);
    if (b[0] === Command.Capture) for (let i = 0; i < 8; i++) ev.notify([0x14, i, 8, ...Array(128).fill(i + 1)]);
  });
  const anim = new FakeChar(ANIM_UUID);
  anim.value = new DataView(Uint8Array.from([1, 30, 0, 12, 1, 10, 0, 0, 4, 0, 0]).buffer);
  const chars: Record<string, FakeChar> = { [ANIM_UUID]: anim, [CONFIG_UUID]: cfg, [COMMAND_UUID]: cmd, [EVENTS_UUID]: ev, [STATE_UUID]: state, [DISPLAY_UUID]: disp };
  const device = Object.assign(new EventTarget(), {
    gatt: {
      get connected() { return connected; },
      async connect() {
        if (failConnects > 0) { failConnects--; throw new Error('connect failed'); }
        connected = true;
        return { getPrimaryService: async (u: string) => { if (u !== SERVICE_UUID) throw new Error('no service'); return { getCharacteristic: async (c: string) => chars[c] }; } };
      },
      disconnect() { connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); },
    },
  });
  const bluetooth = { requestDevice: async (o: RequestDeviceOptions) => { (bluetooth as any).lastOptions = o; return device as unknown as BluetoothDevice; }, lastOptions: undefined as unknown };
  return { bluetooth, device, cfg, ev, state, cmd, disp, anim };
}
const waitStatus = (c: DeckClient, want: string) => new Promise<void>((res) => { if (c.status === want) return res(); const off = c.onStatus((s) => { if (s === want) { off(); res(); } }); });

describe('DeckClient', () => {
  it('connects with a service filter and reads config and state', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    await c.connect();
    expect(c.status).toBe('connected');
    expect((f.bluetooth.lastOptions as { filters: unknown }).filters).toEqual([{ services: [SERVICE_UUID] }]);
    expect((await c.readConfig()).holdMs).toBe(800);
    expect((await c.readState()).batteryPct).toBe(90);
  });
  it('writes the config in ordered chunks and returns the device result', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    await c.connect();
    const code = await c.writeConfig(await c.readConfig());
    expect(code).toBe(0);
    expect(f.cfg.writes.map((w) => [w[0], w[1]])).toEqual([[0, 4], [1, 4], [2, 4], [3, 4]]);
    expect(toHex(new Uint8Array(f.cfg.writes.flatMap((w) => Array.from(w.subarray(2)))))).toBe(toHex(encodeConfig(decodeConfig(fromHex(GOLDEN)))));
  });
  it('writes correctly with a small chunk size too', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    await c.connect();
    expect(await c.writeConfig(await c.readConfig(), 20)).toBe(0);
    expect(f.cfg.writes.length).toBe(19);
  });
  it('writes a display scene in chunks and reads the device result', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    await c.connect();
    expect(c.hasDisplay).toBe(true);
    const prog = Uint8Array.from({ length: 250 }, (_, i) => i);
    expect(await c.writeDisplay(prog)).toBe(0);
    expect(f.disp.writes.map((w) => [w[0], w[1]])).toEqual([[0, 3], [1, 3], [2, 3]]);
    expect(new Uint8Array(f.disp.writes.flatMap((w) => Array.from(w.subarray(2))))).toEqual(prog);
  });
  it('captures the screen: 8 notifications reassembled into 1024 bytes', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    await c.connect();
    const img = await c.captureScreen();
    expect(img.length).toBe(1024); expect(img[0]).toBe(1); expect(img[1023]).toBe(8); expect(img[128 * 3]).toBe(4);
  });
  it('a required step that never answers fails with a clear message and drops the link instead of hanging', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); c.timeoutScale = 0.01;
    const orig = f.device.gatt.connect.bind(f.device.gatt);
    f.device.gatt.connect = async () => { await orig(); return { getPrimaryService: async () => ({ getCharacteristic: (u: string) => (u === COMMAND_UUID ? new Promise(() => undefined) : Promise.resolve(({} as never))) }) } as never; };
    await expect(c.connect()).rejects.toThrow(/did not answer while finding the command channel.*remove remotwa/);
    expect(c.status).toBe('disconnected'); expect(f.device.gatt.connected).toBe(false);
  });
  it('an optional feature that never answers does not block connecting', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); c.timeoutScale = 0.01;
    const orig = f.device.gatt.connect.bind(f.device.gatt);
    f.device.gatt.connect = async () => { const srv = await orig(); const svc = await srv.getPrimaryService(SERVICE_UUID); return { getPrimaryService: async () => ({ getCharacteristic: (u: string) => (u === DISPLAY_UUID || u === ANIM_UUID ? new Promise(() => undefined) : svc.getCharacteristic(u)) }) } as never; };
    await c.connect();
    expect(c.status).toBe('connected'); expect(c.hasDisplay).toBe(false); expect(c.hasAnimation).toBe(false);
  });
  it('reads the animation info record', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    expect(c.hasAnimation).toBe(true);
    expect(await c.readAnimationInfo()).toEqual({ present: true, frames: 30, fps: 12, mode: 1, idleSec: 10, bytes: 1024 });
  });
  it('uploads an animation: BEGIN with the length, numbered chunks, END', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    const file = Uint8Array.from({ length: 600 }, (_, i) => i & 255); const progress: number[] = [];
    expect(await c.uploadAnimation(file, (a) => progress.push(a), 240)).toBe(0);
    const ops = f.cmd.writes.map((w) => Array.from(w));
    expect(ops[0]).toEqual([Command.AnimBegin, 600 & 255, 600 >> 8, 0, 0]);
    expect(ops[ops.length - 1]).toEqual([Command.AnimEnd]);
    expect(f.anim.writes.map((w) => w[0] | (w[1] << 8))).toEqual([0, 1, 2]);
    expect(new Uint8Array(f.anim.writes.flatMap((w) => Array.from(w.subarray(2))))).toEqual(file);
    expect(f.anim.writes.every((w) => w.length <= 242)).toBe(true);
    expect(progress[progress.length - 1]).toBe(600);
  });
  it('stops when the board refuses BEGIN and sends no data', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    (f.cmd as any).onWrite = (b: Uint8Array) => f.ev.notify([0x11, b[0], b[0] === Command.AnimBegin ? 3 : 0]);
    expect(await c.uploadAnimation(new Uint8Array(100))).toBe(3); expect(f.anim.writes.length).toBe(0);
  });
  it('a failed chunk cancels the upload only (argument 1) and rethrows', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    f.anim.writeValueWithResponse = async () => { throw new Error('link lost'); };
    await expect(c.uploadAnimation(new Uint8Array(100))).rejects.toThrow('link lost');
    expect(Array.from(f.cmd.writes[f.cmd.writes.length - 1])).toEqual([Command.AnimDelete, 1]);
  });
  it('sets and deletes the animation with arguments', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    expect(await c.setAnimationSettings(1, 300)).toBe(0); expect(Array.from(f.cmd.writes[0])).toEqual([Command.AnimSettings, 1, 44, 1]);
    expect(await c.deleteAnimation()).toBe(0); expect(Array.from(f.cmd.writes[1])).toEqual([Command.AnimDelete]);
  });
  it('sends a command and returns its ack status', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    await c.connect();
    expect(await c.command(Command.Save)).toBe(0);
    expect(f.cmd.writes[0][0]).toBe(1);
  });
  it('delivers events and state notifications to listeners', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    const events: string[] = []; const states: number[] = [];
    c.onEvent((e) => events.push(e.kind)); c.onState((s) => states.push(s.batteryPct));
    await c.connect();
    f.ev.notify([1, 5]); f.ev.notify([4, 0xff]);
    f.state.notify([0, 2, 0, 27, 0, 0, 55, 0, 0, 0, 1, 0]);
    expect(events).toEqual(['keyDown', 'knob']); expect(states).toEqual([55]);
  });
  it('reconnects after an unexpected disconnect', async () => {
    const f = makeFake({}); const c = new DeckClient(f.bluetooth, [5, 5, 5]);
    await c.connect();
    f.device.gatt.disconnect();                 // simulates the board dropping the link (wantConnected stays true)
    await waitStatus(c, 'reconnecting');
    await waitStatus(c, 'connected');
    expect((await c.readConfig()).holdMs).toBe(800);
  });
  it('gives up after the retry budget and reports disconnected', async () => {
    const f = makeFake({ dropFirstConnects: 99 }); const c = new DeckClient(f.bluetooth, [1, 1]);
    // connect() itself succeeds only if the first gatt.connect works, so connect first with a working fake, then break it
    const ok = makeFake(); const c2 = new DeckClient(ok.bluetooth, [1, 1]);
    await c2.connect();
    (ok.device.gatt as any).connect = async () => { throw new Error('gone'); };
    ok.device.gatt.disconnect();
    await waitStatus(c2, 'disconnected');
    expect(c2.status).toBe('disconnected');
    await expect(c.connect()).rejects.toThrow();
  });
  it('auto-connects to an already-allowed remotwa without the chooser', async () => {
    const f = makeFake(); (f.device as any).name = 'remotwa';
    const bt = { ...f.bluetooth, getDevices: async () => [f.device as unknown as BluetoothDevice] };
    const c = new DeckClient(bt);
    expect(await c.autoConnect()).toBe(true);
    expect(c.status).toBe('connected');
    expect((await c.readConfig()).holdMs).toBe(800);
  });
  it('auto-connects even when the remembered device has a different name', async () => {
    const f = makeFake(); (f.device as any).name = 'Some Keyboard';
    const c = new DeckClient({ ...f.bluetooth, getDevices: async () => [f.device as unknown as BluetoothDevice] });
    expect(await c.autoConnect()).toBe(true); expect(c.status).toBe('connected');
  });
  it('skips a remembered device that is not a remotwa and reports why when none work', async () => {
    const f = makeFake(); (f.device as any).name = 'Other';
    const wrong = Object.assign(new EventTarget(), { name: 'Mouse', gatt: { connect: async () => ({ getPrimaryService: async () => { throw new Error('no service'); } }), disconnect() {} } });
    const c = new DeckClient({ ...f.bluetooth, getDevices: async () => [wrong as unknown as BluetoothDevice, f.device as unknown as BluetoothDevice] });
    expect(await c.autoConnect()).toBe(true);
    const c2 = new DeckClient({ ...f.bluetooth, getDevices: async () => [wrong as unknown as BluetoothDevice] });
    expect(await c2.autoConnect()).toBe(false); expect(c2.autoConnectNote).toMatch(/Mouse.*no service/);
  });
  it('waits until the remembered device is seen advertising before connecting', async () => {
    const f = makeFake(); const dev = f.device as any; dev.name = 'Unknown';
    let seen = false; const realConnect = dev.gatt.connect.bind(dev.gatt);
    dev.gatt.connect = async () => { if (!seen) throw new Error('The GATT connect attempt was cancelled.'); return realConnect(); };
    dev.watchAdvertisements = async () => { setTimeout(() => { seen = true; dev.dispatchEvent(new Event('advertisementreceived')); }, 20); };
    const c = new DeckClient({ ...f.bluetooth, getDevices: async () => [dev] });
    expect(await c.autoConnect()).toBe(true);
  });
  it('reports when the board never advertises', async () => {
    const f = makeFake(); const dev = f.device as any; dev.name = 'Unknown';
    dev.watchAdvertisements = async () => {};
    const c = new DeckClient({ ...f.bluetooth, getDevices: async () => [dev] });
    (c as any).waitForAdvertisement = () => new Promise<boolean>((r) => setTimeout(() => r(false), 10));
    expect(await c.autoConnect()).toBe(false); expect(c.autoConnectNote).toMatch(/not advertising/);
  });
  it('auto-connect quietly does nothing when no device was allowed, unsupported, or the device is away', async () => {
    const f = makeFake();
    expect(await new DeckClient(f.bluetooth).autoConnect()).toBe(false);                       // no getDevices
    expect(await new DeckClient({ ...f.bluetooth, getDevices: async () => [] }).autoConnect()).toBe(false);
    const away = makeFake({ dropFirstConnects: 5 }); (away.device as any).name = 'remotwa';
    const c = new DeckClient({ ...away.bluetooth, getDevices: async () => [away.device as unknown as BluetoothDevice] });
    expect(await c.autoConnect()).toBe(false); expect(c.status).toBe('disconnected');
  });
  it('a user disconnect does not trigger reconnects', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth, [1]);
    await c.connect(); c.disconnect();
    await new Promise((r) => setTimeout(r, 30));
    expect(c.status).toBe('disconnected');
  });
  it('reports a clear error when Web Bluetooth is missing', async () => {
    await expect(new DeckClient(undefined).connect()).rejects.toThrow(/Web Bluetooth/);
  });
  it('times out when the device never answers a command', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth);
    await c.connect();
    f.cmd.writes = []; (f.cmd as any).onWrite = undefined; (f.cmd as any).writeValueWithResponse = async () => undefined;
    await expect(c.command(Command.Version)).rejects.toThrow(/timed out/);
  }, 10000);
});

describe('DeckClient widgets and clock', () => {
  it('setClock sends the local wall-clock time (UTC seconds minus the zone offset) little-endian', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    const now = new Date('2026-12-14T10:30:00Z'); const local = Math.floor(now.getTime() / 1000) - now.getTimezoneOffset() * 60;
    expect(await c.setClock(now)).toBe(0);
    expect(Array.from(f.cmd.writes[0])).toEqual([Command.SetTime, local & 255, (local >>> 8) & 255, (local >>> 16) & 255, (local >>> 24) & 255]);
  });
  it('setDeviceName sends the ASCII name; empty resets; bad names are refused before sending', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    expect(await c.setDeviceName('Desk 2')).toBe(0); expect(Array.from(f.cmd.writes[0])).toEqual([Command.SetName, ...Array.from('Desk 2', (x) => x.charCodeAt(0))]);
    expect(await c.setDeviceName('  ')).toBe(0); expect(Array.from(f.cmd.writes[1])).toEqual([Command.SetName]);
    expect(() => c.setDeviceName('x'.repeat(17))).toThrow(/1-16/); expect(() => c.setDeviceName('caf\u00e9')).toThrow(/plain/);
  });
  it('previewWidget sends the widget id', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    expect(await c.previewWidget(3)).toBe(0); expect(Array.from(f.cmd.writes[0])).toEqual([Command.PreviewWidget, 3]);
  });
});

describe('pairing errors', () => {
  it('recognises refused reads and writes and has a hint that names the steps', () => {
    for (const m of ['GATT operation not permitted', 'Insufficient Authentication', 'Authorization failed', 'encryption required']) expect(looksLikePairingError(m)).toBe(true);
    for (const m of ['Device is out of range', 'NetworkError: GATT Server is disconnected']) expect(looksLikePairingError(m)).toBe(false);
    expect(PAIRING_HINT).toMatch(/remove remotwa/); expect(PAIRING_HINT).toMatch(/6 digits/);
  });
});

describe('DeckClient firmware update', () => {
  it('sends BEGIN with length and CRC-32, numbered chunks, then END; knows the board version', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    expect(c.canUpdateFirmware).toBe(false);
    f.ev.notify([0x12, 0, 8, 0]); expect(c.fwVersion).toBe('0.8.0'); expect(c.canUpdateFirmware).toBe(true);
    const img = Uint8Array.from({ length: 700 }, (_, i) => (i * 7) & 255); const crc = crc32(img); const progress: number[] = [];
    expect(await c.uploadFirmware(img, (a) => progress.push(a), 240)).toBe(0);
    const ops = f.cmd.writes.map((w) => Array.from(w));
    expect(ops[0]).toEqual([Command.FwBegin, 700 & 255, 700 >> 8, 0, 0, crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, (crc >>> 24) & 255]);
    expect(ops[ops.length - 1]).toEqual([Command.FwEnd]);
    expect(f.anim.writes.map((w) => w[0] | (w[1] << 8))).toEqual([0, 1, 2]);
    expect(new Uint8Array(f.anim.writes.flatMap((w) => Array.from(w.subarray(2))))).toEqual(img); expect(progress[progress.length - 1]).toBe(700);
  });
  it('stops when the board refuses, and aborts when the link fails mid-way', async () => {
    const f = makeFake(); const c = new DeckClient(f.bluetooth); await c.connect();
    (f.cmd as any).onWrite = (b: Uint8Array) => f.ev.notify([0x11, b[0], b[0] === Command.FwBegin ? 0xff : 0]);
    expect(await c.uploadFirmware(new Uint8Array(500))).toBe(0xff); expect(f.anim.writes.length).toBe(0);
    const g = makeFake(); const d = new DeckClient(g.bluetooth); await d.connect();
    g.anim.writeValueWithResponse = async () => { throw new Error('link lost'); };
    await expect(d.uploadFirmware(new Uint8Array(500))).rejects.toThrow('link lost');
    expect(Array.from(g.cmd.writes[g.cmd.writes.length - 1])).toEqual([Command.FwAbort]);
  });
});
