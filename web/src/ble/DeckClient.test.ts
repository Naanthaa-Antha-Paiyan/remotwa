import { describe, expect, it } from 'vitest';
import { crc32 } from '../firmware/image';
import { CHUNK_DATA, DeckClient, FRAME_PAYLOAD, MIN_FIRMWARE, PAIRING_HINT, REPORT_SIZE, USAGE_PAGE, looksLikePairingError, type HidDeviceLike, type HidLike } from './DeckClient';
import { decodeConfig, encodeConfig, fromHex, toHex } from '../protocol/codec';
import { Command } from '../protocol/ids';

const GOLDEN = '0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914';
const STATE = Uint8Array.from([0, 2, 0, 27, 0, 0, 90, 0x10, 0x0f, 0, 1, 0]);
const ANIM = Uint8Array.from([1, 30, 0, 12, 1, 10, 0, 0, 4, 0, 0]);

/** A fake board: speaks the vendor-HID frame protocol like the firmware does. */
class FakeDevice extends EventTarget implements HidDeviceLike {
  opened = false; vendorId = 0x303a; productId = 0x8001; productName = '';
  collections = [{ usagePage: USAGE_PAGE }];
  fw = [1, 2, 0]; ackOverride: Record<number, number> = {};
  cmds: number[][] = []; cfg: Uint8Array[] = []; disp: Uint8Array[] = []; up: Uint8Array[] = []; frames = 0;
  silent = false; failUploads = false; data: number[][] = [];
  async open() { this.opened = true; }
  async close() { this.opened = false; }
  report(type: number, payload: number[]) {
    const d = new Uint8Array(REPORT_SIZE); d[0] = type; d[1] = payload.length; d.set(payload, 2);
    const ev = Object.assign(new Event('inputreport'), { reportId: 3, data: new DataView(d.buffer) }); this.dispatchEvent(ev);
  }
  event(bytes: number[]) {
    if (bytes.length <= FRAME_PAYLOAD) return this.report(1, bytes);
    const part = FRAME_PAYLOAD - 2, total = Math.ceil(bytes.length / part);
    for (let i = 0; i < total; i++) this.report(2, [i, total, ...bytes.slice(i * part, (i + 1) * part)]);
  }
  reply(what: number, data: Uint8Array) {
    const part = REPORT_SIZE - 5, total = Math.max(1, Math.ceil(data.length / part));
    for (let i = 0; i < total; i++) this.report(4, [what, i, total, ...data.subarray(i * part, (i + 1) * part)]);
  }
  async sendReport(id: number, data: BufferSource) {
    expect(id).toBe(4);
    const b = new Uint8Array(data as ArrayBuffer); expect(b.length).toBe(REPORT_SIZE);
    this.frames++;
    const ch = b[0], p = Array.from(b.subarray(2, 2 + b[1]));
    if (ch === 6) { this.data.push(p); return; }                  // data for the widgets: no answer
    if (this.silent) return;
    queueMicrotask(() => {
      if (ch === 2) {
        this.cmds.push(p); const op = p[0];
        this.event(op === Command.Version ? [0x11, 4, 0, ...this.fw] : [0x11, op, this.ackOverride[op] ?? 0]);
        if (op === Command.Capture) for (let i = 0; i < 8; i++) this.event([0x14, i, 8, ...Array(128).fill(i + 1)]);
      } else if (ch === 1) { this.cfg.push(Uint8Array.from(p)); if (p[0] === p[1] - 1) this.event([0x10, this.cfg.flatMap((c) => Array.from(c.subarray(2))).length === 361 ? 0 : 6, 1]); }
      else if (ch === 3) { this.disp.push(Uint8Array.from(p)); if (p[0] === p[1] - 1) this.event([0x13, 0]); }
      else if (ch === 4) this.up.push(Uint8Array.from(p));
      else if (ch === 5) this.reply(p[0], p[0] === 1 ? fromHex(GOLDEN) : p[0] === 2 ? Uint8Array.from({ length: 700 }, (_, i) => i & 255) : p[0] === 3 ? ANIM : STATE);
    });
  }
}
class FakeHid extends EventTarget implements HidLike {
  lastOptions: unknown; chosen: HidDeviceLike[] = []; known: HidDeviceLike[] = [];
  constructor(public dev: FakeDevice) { super(); this.chosen = [dev]; this.known = [dev]; }
  async requestDevice(o: unknown) { this.lastOptions = o; return this.chosen; }
  async getDevices() { return this.known; }
}
const make = () => { const dev = new FakeDevice(); const hid = new FakeHid(dev); return { dev, hid, client: new DeckClient(hid) }; };
const waitStatus = (c: DeckClient, want: string) => new Promise<void>((res) => { if (c.status === want) return res(); const off = c.onStatus((s) => { if (s === want) { off(); res(); } }); });
const flat = (chunks: Uint8Array[], skip: number) => new Uint8Array(chunks.flatMap((w) => Array.from(w.subarray(skip))));

describe('DeckClient over WebHID', () => {
  it('connects with the vendor usage page filter, reads the version, then config and state through read requests', async () => {
    const { hid, client, dev } = make();
    await client.connect();
    expect(client.status).toBe('connected'); expect(client.fwVersion).toBe('1.2.0');
    expect(hid.lastOptions).toEqual({ filters: [{ usagePage: USAGE_PAGE, usage: 1 }] });
    expect(dev.opened).toBe(true);
    expect((await client.readConfig()).holdMs).toBe(800);
    expect((await client.readState()).batteryPct).toBe(90);
    expect(client.deviceName).toBe('remotwa');
  });
  it('refuses firmware that predates the HID settings channel, with a clear message', async () => {
    const { dev, client } = make(); dev.fw = [1, 1, 1];
    await expect(client.connect()).rejects.toThrow(new RegExp(`1\\.1\\.1.*${MIN_FIRMWARE.replace(/\./g, '\\.')}`));
    expect(client.status).toBe('disconnected'); expect(dev.opened).toBe(false);
  });
  it('writes the config in ordered 59-byte chunks that fit one report and returns the device result', async () => {
    const { dev, client } = make(); await client.connect();
    expect(await client.writeConfig(await client.readConfig())).toBe(0);
    expect(dev.cfg.length).toBe(Math.ceil(361 / CHUNK_DATA));
    expect(dev.cfg.map((w) => [w[0], w[1]])).toEqual(dev.cfg.map((_, i) => [i, dev.cfg.length]));
    expect(dev.cfg.every((w) => w.length <= FRAME_PAYLOAD)).toBe(true);
    expect(toHex(flat(dev.cfg, 2))).toBe(toHex(encodeConfig(decodeConfig(fromHex(GOLDEN)))));
  });
  it('writes a display scene in chunks and reads one back (a multi-frame reply)', async () => {
    const { dev, client } = make(); await client.connect();
    const prog = Uint8Array.from({ length: 250 }, (_, i) => i);
    expect(await client.writeDisplay(prog)).toBe(0);
    expect(flat(dev.disp, 2)).toEqual(prog);
    const scene = await client.readDisplay();
    expect(scene.length).toBe(700); expect(scene[699]).toBe(699 & 255); expect(scene[100]).toBe(100);
  });
  it('captures the screen: long events arrive as fragments and are put back together (1024 bytes)', async () => {
    const { client } = make(); await client.connect();
    const img = await client.captureScreen();
    expect(img.length).toBe(1024); expect(img[0]).toBe(1); expect(img[1023]).toBe(8); expect(img[128 * 3]).toBe(4);
  });
  it('reads the animation info record', async () => {
    const { client } = make(); await client.connect();
    expect(client.hasAnimation).toBe(true);
    expect(await client.readAnimationInfo()).toEqual({ present: true, frames: 30, fps: 12, mode: 1, idleSec: 10, bytes: 1024 });
  });
  it('uploads an animation: BEGIN with the length, numbered chunks of 59 bytes, END', async () => {
    const { dev, client } = make();
    await client.connect(); dev.cmds.length = 0;
    const file = Uint8Array.from({ length: 600 }, (_, i) => i & 255); const progress: number[] = [];
    expect(await client.uploadAnimation(file, (a) => progress.push(a))).toBe(0);
    expect(dev.cmds[0]).toEqual([Command.AnimBegin, 600 & 255, 600 >> 8, 0, 0]);
    expect(dev.cmds[dev.cmds.length - 1]).toEqual([Command.AnimEnd]);
    expect(dev.up.map((w) => w[0] | (w[1] << 8))).toEqual(Array.from({ length: Math.ceil(600 / CHUNK_DATA) }, (_, i) => i));
    expect(flat(dev.up, 2)).toEqual(file);
    expect(progress[progress.length - 1]).toBe(600);
  });
  it('stops when the board refuses BEGIN and sends no data', async () => {
    const { dev, client } = make(); await client.connect(); dev.ackOverride[Command.AnimBegin] = 3;
    expect(await client.uploadAnimation(new Uint8Array(100))).toBe(3); expect(dev.up.length).toBe(0);
  });
  it('a failed chunk cancels the upload only (argument 1) and rethrows', async () => {
    const { dev, client } = make(); await client.connect();
    const real = dev.sendReport.bind(dev);
    dev.sendReport = async (id, data) => { if (new Uint8Array(data as ArrayBuffer)[0] === 4) throw new Error('link lost'); return real(id, data); };
    await expect(client.uploadAnimation(new Uint8Array(100))).rejects.toThrow('link lost');
    expect(dev.cmds[dev.cmds.length - 1]).toEqual([Command.AnimDelete, 1]);
  });
  it('sets and deletes the animation with arguments, sends a command and returns its ack', async () => {
    const { dev, client } = make(); await client.connect(); dev.cmds.length = 0;
    expect(await client.setAnimationSettings(1, 300)).toBe(0); expect(dev.cmds[0]).toEqual([Command.AnimSettings, 1, 44, 1]);
    expect(await client.deleteAnimation()).toBe(0); expect(dev.cmds[1]).toEqual([Command.AnimDelete]);
    expect(await client.command(Command.Save)).toBe(0); expect(dev.cmds[2]).toEqual([1]);
  });
  it('delivers events and state frames to listeners', async () => {
    const { dev, client } = make();
    const events: string[] = []; const states: number[] = [];
    client.onEvent((e) => events.push(e.kind)); client.onState((s) => states.push(s.batteryPct));
    await client.connect(); events.length = 0;
    dev.event([1, 5]); dev.event([4, 0xff]); dev.report(3, [0, 2, 0, 27, 0, 0, 55, 0, 0, 0, 1, 0]);
    expect(events).toEqual(['keyDown', 'knob']); expect(states).toEqual([55]);
  });
  it('times out when the board never answers a command', async () => {
    const { dev, client } = make(); await client.connect(); dev.silent = true;
    await expect(client.command(Command.Version, [], 50)).rejects.toThrow(/timed out/);
  });
  it('a board that stays silent while connecting gives a clear error with the pairing steps', async () => {
    const { dev, client } = make(); dev.silent = true;
    (client as unknown as { command: () => Promise<number> }).command = () => Promise.reject(new Error('timed out'));
    await expect(client.connect()).rejects.toThrow(/did not answer.*Bluetooth/s);
    expect(client.status).toBe('disconnected');
  });
});

describe('data for the widgets', () => {
  it('sends a data frame on channel 6 and refuses bad ones', async () => {
    const { client, dev } = make(); await client.connect();
    await client.sendData([1, 10, 20, 30, 255]); expect(dev.data).toEqual([[1, 10, 20, 30, 255]]);
    await expect(client.sendData([])).rejects.toThrow(/1-61/); await expect(client.sendData(new Array(62).fill(0))).rejects.toThrow(/1-61/);
    client.disconnect(); await waitStatus(client, 'disconnected'); await expect(client.sendData([1, 2, 3, 4, 5])).rejects.toThrow(/not connected/);
  });
});

describe('automatic detection', () => {
  it('opens an already-allowed board without the chooser, and keeps following it', async () => {
    const { client, hid, dev } = make();
    expect(await client.autoConnect()).toBe(true); expect(client.status).toBe('connected'); expect(hid.lastOptions).toBeUndefined();
    // the board goes away (Bluetooth drops) and comes back: it is opened again by itself
    dev.opened = false; hid.dispatchEvent(Object.assign(new Event('disconnect'), { device: dev }));
    expect(client.status).toBe('reconnecting');
    hid.dispatchEvent(Object.assign(new Event('connect'), { device: dev }));
    await waitStatus(client, 'connected'); expect(dev.opened).toBe(true);
    expect((await client.readConfig()).holdMs).toBe(800);
  });
  it('two auto-connects at once open the board only once', async () => {
    const { client, dev } = make(); let opens = 0; const real = dev.open.bind(dev); dev.open = async () => { opens++; await new Promise((r) => setTimeout(r, 10)); return real(); };
    const [a, b] = await Promise.all([client.autoConnect(), client.autoConnect()]);
    expect(a).toBe(true); expect(b).toBe(true); expect(opens).toBe(1);
  });
  it('auto-connect with nothing allowed yet says so and still opens the board when it appears later', async () => {
    const { client, hid, dev } = make(); hid.known = [];
    expect(await client.autoConnect()).toBe(false); expect(client.autoConnectNote).toMatch(/click Connect/);
    hid.dispatchEvent(Object.assign(new Event('connect'), { device: dev }));
    await waitStatus(client, 'connected');
  });
  it('ignores other HID devices and does nothing without WebHID', async () => {
    const { client, hid } = make(); hid.known = [Object.assign(new FakeDevice(), { collections: [{ usagePage: 1 }] })];
    expect(await client.autoConnect()).toBe(false);
    const none = new DeckClient(undefined);
    expect(await none.autoConnect()).toBe(false); await expect(none.connect()).rejects.toThrow(/WebHID/);
  });
  it('a board that is silent after a power cycle is retried by itself until it answers', async () => {
    const { client, dev } = make(); client.openTimeoutMs = 30; client.retryMs = 20; dev.silent = true;
    expect(await client.autoConnect()).toBe(false); expect(client.status).toBe('reconnecting');
    await new Promise((r) => setTimeout(r, 120)); expect(client.status).toBe('reconnecting');   // still silent: keeps trying, no error screen
    dev.silent = false; await waitStatus(client, 'connected');
    expect((await client.readConfig()).holdMs).toBe(800);
  });
  it('a user disconnect closes the device and does not reconnect', async () => {
    const { client, hid, dev } = make(); await client.connect();
    client.disconnect(); await waitStatus(client, 'disconnected');
    hid.dispatchEvent(Object.assign(new Event('connect'), { device: dev }));
    await new Promise((r) => setTimeout(r, 30));
    expect(client.status).toBe('disconnected'); expect(dev.opened).toBe(false);
  });
});

describe('DeckClient widgets and clock', () => {
  it('setClock sends the local wall-clock time (UTC seconds minus the zone offset) little-endian', async () => {
    const { dev, client } = make(); await client.connect(); dev.cmds.length = 0;
    const now = new Date('2026-12-14T10:30:00Z'); const local = Math.floor(now.getTime() / 1000) - now.getTimezoneOffset() * 60;
    expect(await client.setClock(now)).toBe(0);
    expect(dev.cmds[0]).toEqual([Command.SetTime, local & 255, (local >>> 8) & 255, (local >>> 16) & 255, (local >>> 24) & 255]);
  });
  it('setDeviceName sends the ASCII name; empty resets; bad names are refused before sending', async () => {
    const { dev, client } = make(); await client.connect(); dev.cmds.length = 0;
    expect(await client.setDeviceName('Desk 2')).toBe(0); expect(dev.cmds[0]).toEqual([Command.SetName, ...Array.from('Desk 2', (x) => x.charCodeAt(0))]);
    expect(await client.setDeviceName('  ')).toBe(0); expect(dev.cmds[1]).toEqual([Command.SetName]);
    expect(() => client.setDeviceName('x'.repeat(17))).toThrow(/1-16/); expect(() => client.setDeviceName('café')).toThrow(/plain/);
  });
  it('previewWidget sends the widget id', async () => {
    const { dev, client } = make(); await client.connect(); dev.cmds.length = 0;
    expect(await client.previewWidget(3)).toBe(0); expect(dev.cmds[0]).toEqual([Command.PreviewWidget, 3]);
  });
});

describe('pairing errors', () => {
  it('recognises refused access and has a hint that names the Windows steps', () => {
    for (const m of ['Access denied', 'Insufficient Authentication', 'Authorization failed', 'encryption required']) expect(looksLikePairingError(m)).toBe(true);
    for (const m of ['Device is out of range', 'The device was disconnected']) expect(looksLikePairingError(m)).toBe(false);
    expect(PAIRING_HINT).toMatch(/Bluetooth & devices/); expect(PAIRING_HINT).toMatch(/6 digits/);
  });
});

describe('DeckClient firmware update', () => {
  it('sends BEGIN with length and CRC-32, numbered chunks, then END; knows the board version', async () => {
    const { dev, client } = make(); await client.connect();
    expect(client.canUpdateFirmware).toBe(true); dev.cmds.length = 0;
    const img = Uint8Array.from({ length: 700 }, (_, i) => (i * 7) & 255); const crc = crc32(img); const progress: number[] = [];
    expect(await client.uploadFirmware(img, (a) => progress.push(a))).toBe(0);
    expect(dev.cmds[0]).toEqual([Command.FwBegin, 700 & 255, 700 >> 8, 0, 0, crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, (crc >>> 24) & 255]);
    expect(dev.cmds[dev.cmds.length - 1]).toEqual([Command.FwEnd]);
    expect(flat(dev.up, 2)).toEqual(img); expect(progress[progress.length - 1]).toBe(700);
  });
  it('stops when the board refuses, and aborts when the link fails mid-way', async () => {
    const a = make(); await a.client.connect(); a.dev.ackOverride[Command.FwBegin] = 0xff;
    expect(await a.client.uploadFirmware(new Uint8Array(500))).toBe(0xff); expect(a.dev.up.length).toBe(0);
    const b = make(); await b.client.connect();
    const real = b.dev.sendReport.bind(b.dev);
    b.dev.sendReport = async (id, data) => { if (new Uint8Array(data as ArrayBuffer)[0] === 4) throw new Error('link lost'); return real(id, data); };
    await expect(b.client.uploadFirmware(new Uint8Array(500))).rejects.toThrow('link lost');
    expect(b.dev.cmds[b.dev.cmds.length - 1]).toEqual([Command.FwAbort]);
  });
});
