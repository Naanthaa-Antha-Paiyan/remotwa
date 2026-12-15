// The only code that talks to the board. It uses WebHID on the board's vendor HID collection (usage page 0xFF42), which rides on the
// Bluetooth keyboard link Windows already holds: one Bluetooth connection, no second pairing. UI code uses this class only.
// Frames (63-byte reports): docs/webhid-plan.md and docs/ble-protocol.md.
import { chunkConfig, decodeConfig, encodeConfig, type Config } from '../protocol/codec';
import { Command as Cmd, EventType, type Command } from '../protocol/ids';
import { compareVersions, crc32 } from '../firmware/image';
import { parseEvent, parseState, type DeckEvent, type DeviceState } from '../protocol/messages';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export const USAGE_PAGE = 0xff42;
export const REPORT_IN = 3, REPORT_OUT = 4, REPORT_SIZE = 63;
/** Firmware that has every channel (config, display, animation, update) on the HID link. */
export const MIN_FIRMWARE = '1.2.0';
/** Largest payload of one frame (the report minus channel and length bytes), and the data that fits in a config/display chunk or an upload chunk. */
export const FRAME_PAYLOAD = REPORT_SIZE - 2, CHUNK_DATA = FRAME_PAYLOAD - 2;

enum Out { Config = 1, Command = 2, Display = 3, Upload = 4, Read = 5, Data = 6 }
enum In { Event = 1, Fragment = 2, State = 3, Read = 4 }
enum What { Config = 1, Scene = 2, Anim = 3, State = 4 }

export interface HidDeviceLike extends EventTarget {
  opened: boolean; vendorId: number; productId: number; productName?: string;
  collections: { usagePage?: number }[];
  open(): Promise<void>; close(): Promise<void>;
  sendReport(reportId: number, data: BufferSource): Promise<void>;
}
export interface HidLike extends EventTarget {
  requestDevice(options: { filters: { usagePage?: number; usage?: number }[] }): Promise<HidDeviceLike[]>;
  getDevices(): Promise<HidDeviceLike[]>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isDeck = (d: HidDeviceLike) => d.collections.some((c) => c.usagePage === USAGE_PAGE);

/** The board's settings need a paired Bluetooth link (the passkey is shown on the board). */
export const PAIRING_HINT = 'Pair the board in Windows Settings > Bluetooth & devices > Add device > Bluetooth (type the 6 digits shown on the board\'s screen). If remotwa is already listed but does not work here, remove it, switch the board off and on, and pair it again.';
export const looksLikePairingError = (m: string) => /authenticat|authoriz|permission|not permitted|insufficient|encrypt|security|pairing|access denied/i.test(m);

export class DeckClient {
  private device: HidDeviceLike | null = null;
  private wantConnected = false;
  private watching = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Pause between automatic reopen attempts while the board is away or silent (ms); tests shorten it. */
  retryMs = 4000;
  /** How long to wait for the board's answer to the first request after opening it (ms); tests shorten it. */
  openTimeoutMs = 4000;
  private eventListeners = new Set<(e: DeckEvent) => void>();
  private stateListeners = new Set<(s: DeviceState) => void>();
  private statusListeners = new Set<(s: ConnectionStatus, detail?: string) => void>();
  private frag: { total: number; parts: Map<number, Uint8Array> } | null = null;
  private replies = new Map<number, { total: number; parts: Map<number, Uint8Array> }>();
  private replyWaiters = new Set<(what: number) => void>();
  status: ConnectionStatus = 'disconnected';
  /** Why the last autoConnect did not connect (shown in the log). */
  autoConnectNote = '';
  /** Firmware version string last reported by the board ("1.2.0"), or null while unknown. */
  fwVersion: string | null = null;

  constructor(private hid: HidLike | undefined = typeof navigator !== 'undefined' ? ((navigator as unknown as { hid?: HidLike }).hid) : undefined) {}

  static isSupported(): boolean { return typeof navigator !== 'undefined' && !!(navigator as unknown as { hid?: unknown }).hid; }

  /** Name for the connection panel: the product name Windows reports (usually empty for a Bluetooth HID device), else remotwa. */
  get deviceName(): string | null {
    if (!this.device) return null;
    const n = this.device.productName?.trim();
    return n && !/^unknown/i.test(n) ? n : 'remotwa';
  }

  onEvent(fn: (e: DeckEvent) => void) { this.eventListeners.add(fn); return () => this.eventListeners.delete(fn); }
  onState(fn: (s: DeviceState) => void) { this.stateListeners.add(fn); return () => this.stateListeners.delete(fn); }
  onStatus(fn: (s: ConnectionStatus, detail?: string) => void) { this.statusListeners.add(fn); return () => this.statusListeners.delete(fn); }
  private setStatus(s: ConnectionStatus, detail?: string) { this.status = s; this.statusListeners.forEach((f) => f(s, detail)); }
  private emit(e: DeckEvent) { this.eventListeners.forEach((f) => f(e)); }

  /** Must be called from a user gesture (button click): shows the browser's device chooser. */
  async connect(): Promise<void> {
    if (!this.hid) throw new Error('WebHID is not available in this browser (use Chrome or Edge on localhost)');
    this.setStatus('connecting');
    try {
      const picked = await this.hid.requestDevice({ filters: [{ usagePage: USAGE_PAGE, usage: 1 }] });
      const dev = picked.find(isDeck);
      if (!dev) throw new Error('No remotwa was chosen. Pick the entry for your board (a Bluetooth HID device named "Unknown Device (303A:8001)" or remotwa).');
      this.wantConnected = true;
      this.watch();
      await this.openDevice(dev);
    } catch (e) {
      this.wantConnected = false;
      await this.closeQuietly();
      const msg = e instanceof Error ? e.message : String(e);
      const withHint = looksLikePairingError(msg) && !msg.includes(PAIRING_HINT) ? `${msg} ${PAIRING_HINT}` : msg;
      this.setStatus('disconnected', withHint);
      throw withHint === msg ? e : new Error(withHint);
    }
  }

  /** Opens a board the user already allowed, without the chooser. Returns false when not possible (never throws). */
  private autoRun: Promise<boolean> | null = null;
  autoConnect(): Promise<boolean> {
    // One at a time: React's dev mode runs effects twice, and two opens of the same device at once fail.
    if (!this.autoRun) this.autoRun = this.autoConnectInner().then((ok) => { console.info('[remotwa] auto-connect:', ok ? 'connected' : this.autoConnectNote || 'skipped'); return ok; }).finally(() => { this.autoRun = null; });
    return this.autoRun;
  }
  private async autoConnectInner(): Promise<boolean> {
    if (!this.hid) { this.autoConnectNote = 'WebHID is not available in this browser'; return false; }
    if (this.status !== 'disconnected') return false;
    let all: HidDeviceLike[];
    try { all = (await this.hid.getDevices()).filter(isDeck); } catch (e) { this.autoConnectNote = `could not list allowed devices: ${e instanceof Error ? e.message : String(e)}`; return false; }
    this.wantConnected = true; this.watch();            // from now on the board is opened by itself whenever it shows up
    if (all.length === 0) { this.autoConnectNote = 'no board allowed yet (or it is switched off or not paired); click Connect once'; this.wantConnected = true; return false; }
    this.setStatus('connecting');
    try { await this.openDevice(all[0]); return true; }
    catch (e) {
      this.autoConnectNote = e instanceof Error ? e.message : String(e); await this.closeQuietly();
      // The board may just be waking up (Windows re-enables the link a few seconds after a power cycle): keep trying quietly instead of giving up.
      this.setStatus('reconnecting', 'the board is not answering yet, trying again'); this.scheduleRetry();
      return false;
    }
  }

  /** Reopens the board by itself until it answers, as long as the user wants it connected. */
  private scheduleRetry(delay = this.retryMs) {
    if (this.retryTimer || !this.wantConnected || !this.hid) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.wantConnected || this.status === 'connected' || this.status === 'connecting') return;
      void (async () => {
        let dev: HidDeviceLike | undefined;
        try { dev = (await this.hid!.getDevices()).find(isDeck); } catch { /* try again */ }
        if (!dev) { this.setStatus('reconnecting', 'waiting for the board'); this.scheduleRetry(); return; }
        try { await this.closeQuietly(); await this.openDevice(dev); }
        catch (e) { await this.closeQuietly(); this.autoConnectNote = e instanceof Error ? e.message : String(e); this.setStatus('reconnecting', 'the board is not answering yet, trying again'); this.scheduleRetry(); }
      })();
    }, delay);
  }
  private cancelRetry() { if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; } }

  /** Follows the board coming and going: it is opened automatically when it appears, and the app says so when it goes away. */
  private watch() {
    if (this.watching || !this.hid) return;
    this.watching = true;
    this.hid.addEventListener('connect', (ev) => {
      const d = (ev as unknown as { device: HidDeviceLike }).device;
      if (!isDeck(d) || !this.wantConnected || this.status === 'connected' || this.status === 'connecting') return;
      this.setStatus('reconnecting', 'the board is back');
      void sleep(400).then(() => this.openDevice(d)).catch(async () => { await this.closeQuietly(); this.setStatus('reconnecting', 'the board is not answering yet, trying again'); this.scheduleRetry(); });
    });
    this.hid.addEventListener('disconnect', (ev) => {
      const d = (ev as unknown as { device: HidDeviceLike }).device;
      if (d !== this.device) return;
      this.device = null; this.fwVersion = null;
      this.setStatus(this.wantConnected ? 'reconnecting' : 'disconnected', this.wantConnected ? 'waiting for the board to come back' : undefined);
      this.scheduleRetry();                              // some Windows versions never send the "connect" event after a power cycle
    });
  }

  private async openDevice(dev: HidDeviceLike): Promise<void> {
    if (!dev.opened) await dev.open();
    this.device = dev; this.fwVersion = null; this.frag = null; this.replies.clear();
    dev.addEventListener('inputreport', this.onReport);
    // The version tells whether this firmware has every channel on the HID link.
    const st = await this.command(Cmd.Version, [], this.openTimeoutMs).catch(() => { throw new Error('The board did not answer. ' + PAIRING_HINT); });
    void st;
    if (this.fwVersion === null || compareVersions(this.fwVersion, MIN_FIRMWARE) < 0) {
      throw new Error(`The board runs firmware ${this.fwVersion ?? 'older than 1.1.0'}; settings over WebHID need ${MIN_FIRMWARE} or newer. Flash it once with the USB cable (see the README), then connect again.`);
    }
    this.cancelRetry(); this.setStatus('connected');
  }

  private async closeQuietly() {
    const d = this.device; this.device = null;
    try { d?.removeEventListener('inputreport', this.onReport); if (d?.opened) await d.close(); } catch { /* ignore */ }
  }

  disconnect(): void {
    this.wantConnected = false; this.cancelRetry();
    void this.closeQuietly().then(() => this.setStatus('disconnected'));
  }

  // ---------------- frames ----------------
  private onReport = (ev: Event) => {
    const e = ev as unknown as { reportId: number; data: DataView };
    if (e.reportId !== REPORT_IN) return;
    const d = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength).slice();
    const type = d[0], len = Math.min(d[1], d.length - 2), p = d.subarray(2, 2 + len);
    if (type === In.Event) this.handleEvent(p.slice());
    else if (type === In.Fragment) this.handleFragment(p);
    else if (type === In.State) { try { const s = parseState(p.slice()); this.stateListeners.forEach((f) => f(s)); } catch { /* ignore malformed packet */ } }
    else if (type === In.Read) this.handleRead(p);
  };

  private handleEvent(bytes: Uint8Array) {
    const e = parseEvent(bytes); if (e.kind === 'version') this.fwVersion = e.text;
    this.emit(e);
    // Firmware 0.8.1+ puts the version inside the ack of the version request: announce it as a version event too.
    if (e.kind === 'commandAck' && e.version) { this.fwVersion = e.version; this.emit({ kind: 'version', text: e.version }); }
  }
  private handleFragment(p: Uint8Array) {
    const idx = p[0], total = p[1];
    if (idx === 0 || !this.frag || this.frag.total !== total) this.frag = { total, parts: new Map() };
    this.frag.parts.set(idx, p.slice(2));
    if (this.frag.parts.size === total) {
      const size = [...this.frag.parts.values()].reduce((a, x) => a + x.length, 0), out = new Uint8Array(size); let off = 0;
      for (let i = 0; i < total; i++) { const x = this.frag.parts.get(i); if (!x) { this.frag = null; return; } out.set(x, off); off += x.length; }
      this.frag = null; this.handleEvent(out);
    }
  }
  private handleRead(p: Uint8Array) {
    const what = p[0], idx = p[1], total = p[2];
    let r = this.replies.get(what);
    if (!r || idx === 0) { r = { total, parts: new Map() }; this.replies.set(what, r); }
    r.parts.set(idx, p.slice(3));
    if (r.parts.size === r.total) this.replyWaiters.forEach((f) => f(what));
  }

  private async sendFrame(channel: number, payload: ArrayLike<number>): Promise<void> {
    const dev = this.device; if (!dev?.opened) throw new Error('not connected');
    if (payload.length > FRAME_PAYLOAD) throw new Error('frame too long');
    const f = new Uint8Array(REPORT_SIZE); f[0] = channel; f[1] = payload.length; f.set(payload as ArrayLike<number>, 2);
    await dev.sendReport(REPORT_OUT, f);
  }

  private async request(what: number, ms = 4000): Promise<Uint8Array> {
    this.replies.delete(what);
    const done = new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => { this.replyWaiters.delete(check); reject(new Error('timed out waiting for the device')); }, ms);
      const check = (w: number) => {
        if (w !== what) return; const r = this.replies.get(what); if (!r || r.parts.size < r.total) return;
        clearTimeout(timer); this.replyWaiters.delete(check);
        const out: number[] = []; for (let i = 0; i < r.total; i++) out.push(...(r.parts.get(i) ?? [])); resolve(Uint8Array.from(out));
      };
      this.replyWaiters.add(check);
    });
    done.catch(() => undefined);
    await this.sendFrame(Out.Read, [what]);
    return done;
  }

  private waitFor<T extends DeckEvent>(pred: (e: DeckEvent) => e is T, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const off = this.onEvent((e) => { if (pred(e)) { clearTimeout(timer); off(); resolve(e); } });
      const timer = setTimeout(() => { off(); reject(new Error('timed out waiting for the device')); }, ms);
    });
  }

  // ---------------- API ----------------
  async readConfig(): Promise<Config> { return decodeConfig(await this.request(What.Config)); }
  async readState(): Promise<DeviceState> { return parseState(await this.request(What.State)); }

  /** Writes the config (chunked) and returns the device's result code (0 = accepted; applied live, NOT saved). */
  async writeConfig(cfg: Config, chunkPayload = CHUNK_DATA): Promise<number> {
    const result = this.waitFor((e): e is Extract<DeckEvent, { kind: 'configResult' }> => e.kind === 'configResult', 4000);
    result.catch(() => undefined);
    for (const ch of chunkConfig(encodeConfig(cfg), chunkPayload)) await this.sendFrame(Out.Config, ch);
    return (await result).code;
  }

  get hasDisplay(): boolean { return !!this.device?.opened; }
  /** Reads the scene program the board is showing right now (saved scene, a live preview, or the built-in default). */
  async readDisplay(): Promise<Uint8Array> { return this.request(What.Scene); }

  /** Writes a compiled scene (chunked). Returns the device result code (0 = accepted and shown live, NOT saved). */
  async writeDisplay(program: Uint8Array, chunkPayload = CHUNK_DATA): Promise<number> {
    const result = this.waitFor((e): e is Extract<DeckEvent, { kind: 'displayResult' }> => e.kind === 'displayResult', 4000);
    result.catch(() => undefined);
    for (const ch of chunkConfig(program, chunkPayload)) await this.sendFrame(Out.Display, ch);
    return (await result).code;
  }

  /** Asks the board for its OLED frame buffer (1024 bytes: 8 pages of 128 columns, bit 0 = top pixel of the page). */
  async captureScreen(): Promise<Uint8Array> {
    const parts = new Map<number, Uint8Array>(); let total = 0;
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error('the board did not send the screen in time')); }, 5000);
      const off = this.onEvent((e) => {
        if (e.kind === 'capture') {
          parts.set(e.index, e.data); total = e.total;
          if (parts.size === total) {
            clearTimeout(timer); off();
            const out = new Uint8Array(total * 128);
            for (const [i, d] of parts) out.set(d.subarray(0, 128), i * 128);
            resolve(out);
          }
        } else if (e.kind === 'commandAck' && e.op === Cmd.Capture && e.status !== 0) { clearTimeout(timer); off(); reject(new Error('the board has no display')); }
      });
      this.sendFrame(Out.Command, [Cmd.Capture]).catch((err) => { clearTimeout(timer); off(); reject(err); });
    });
  }

  get hasAnimation(): boolean { return !!this.device?.opened; }
  /** Reads what animation the board holds and how it is played. */
  async readAnimationInfo(): Promise<AnimInfo> { return parseAnimInfo(await this.request(What.Anim)); }

  /** For checks only (throughput test): sends one upload chunk. */
  sendUploadForTest(data: Uint8Array, seq: number) { return this.sendUpload(data, seq); }
  private async sendUpload(data: Uint8Array, seq: number) {
    const buf = new Uint8Array(2 + data.length); buf[0] = seq & 255; buf[1] = seq >> 8; buf.set(data, 2);
    await this.sendFrame(Out.Upload, buf);
  }

  /** Uploads an animation file. Resolves with the board's status (0 = stored). Nothing changes on the board unless the whole file arrives and validates. */
  async uploadAnimation(file: Uint8Array, onProgress?: (sent: number, total: number) => void, chunk = CHUNK_DATA): Promise<number> {
    const begin = await this.command(Cmd.AnimBegin, [file.length & 255, (file.length >> 8) & 255, (file.length >> 16) & 255, (file.length >>> 24) & 255], 8000);
    if (begin !== 0) return begin;
    try {
      for (let seq = 0, off = 0; off < file.length; seq++, off += chunk) {
        await this.sendUpload(file.subarray(off, off + chunk), seq);
        if (seq % 16 === 0) onProgress?.(off, file.length);
      }
    } catch (e) { await this.command(Cmd.AnimDelete, [1], 8000).catch(() => undefined); throw e; }   // argument 1 = cancel the upload only
    onProgress?.(file.length, file.length);
    return this.command(Cmd.AnimEnd, [], 20000);
  }
  /** mode: 0 off, 1 when idle for `idleSec` seconds, 2 always (except while a message shows). */
  setAnimationSettings(mode: number, idleSec: number): Promise<number> { return this.command(Cmd.AnimSettings, [mode, idleSec & 255, idleSec >> 8]); }
  /** Sets the board's clock to this computer's local time (the board has no time source of its own). */
  setClock(now = new Date()): Promise<number> {
    const local = Math.floor(now.getTime() / 1000) - now.getTimezoneOffset() * 60;      // seconds since 1970 as read on a wall clock here
    return this.command(Cmd.SetTime, [local & 255, (local >>> 8) & 255, (local >>> 16) & 255, (local >>> 24) & 255]);
  }
  /** Shows a widget on the board for 20 seconds (any key press on the board ends it). */
  previewWidget(id: number): Promise<number> { return this.command(Cmd.PreviewWidget, [id]); }
  /** Sets the Bluetooth name the board advertises (1-16 printable characters; empty = back to "remotwa"). Takes effect after the board restarts. */
  setDeviceName(name: string): Promise<number> {
    const t = name.trim(); if (t.length > 16 || /[^\x20-\x7e]/.test(t)) throw new Error('The name must be 1-16 plain characters (letters, digits, spaces, punctuation).');
    return this.command(Cmd.SetName, Array.from(t, (ch) => ch.charCodeAt(0)));
  }
  /** True when this board's firmware can install an update sent over the HID link. */
  get canUpdateFirmware(): boolean { return this.fwVersion !== null && compareVersions(this.fwVersion, MIN_FIRMWARE) >= 0; }
  /**
   * Sends a firmware image. Resolves with the board's status (0 = verified and installed; the board then restarts and the link drops).
   * The running firmware is untouched unless the whole image arrives, its checksum matches and the board accepts it.
   */
  async uploadFirmware(image: Uint8Array, onProgress?: (sent: number, total: number) => void, chunk = CHUNK_DATA): Promise<number> {
    const crc = crc32(image); const n = image.length;
    const begin = await this.command(Cmd.FwBegin, [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255, crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, (crc >>> 24) & 255], 15000);
    if (begin !== 0) return begin;
    try {
      for (let seq = 0, off = 0; off < n; seq++, off += chunk) {
        await this.sendUpload(image.subarray(off, off + chunk), seq);
        if (seq % 64 === 0) onProgress?.(off, n);
      }
    } catch (e) { await this.command(Cmd.FwAbort, [], 5000).catch(() => undefined); throw e; }
    onProgress?.(n, n);
    return this.command(Cmd.FwEnd, [], 40000);
  }
  deleteAnimation(): Promise<number> { return this.command(Cmd.AnimDelete, []); }

  /** Sends a command (with optional arguments) and returns the ack status (0 = ok). */
  /** Numbers for the OLED widgets (PC stats, YouTube): `[type][data...]`, up to 61 bytes, no answer. Used by the Windows tray app. */
  async sendData(payload: ArrayLike<number>): Promise<void> {
    if (this.status !== 'connected') throw new Error('not connected');
    if (payload.length < 1 || payload.length > FRAME_PAYLOAD) throw new Error(`data frame must be 1-${FRAME_PAYLOAD} bytes`);
    await this.sendFrame(Out.Data, payload);
  }

  async command(op: Command, args: number[] = [], timeoutMs = 4000): Promise<number> {
    const ack = this.waitFor((e): e is Extract<DeckEvent, { kind: 'commandAck' }> => e.kind === 'commandAck' && e.op === op, timeoutMs);
    ack.catch(() => undefined);
    await this.sendFrame(Out.Command, [op, ...args]);
    return (await ack).status;
  }
}

export interface AnimInfo { present: boolean; frames: number; fps: number; mode: number; idleSec: number; bytes: number }
export function parseAnimInfo(b: Uint8Array): AnimInfo {
  if (b.length < 11) throw new Error('unexpected animation info');
  return { present: b[0] === 1, frames: b[1] | (b[2] << 8), fps: b[3], mode: b[4], idleSec: b[5] | (b[6] << 8), bytes: (b[7] | (b[8] << 8) | (b[9] << 16) | (b[10] << 24)) >>> 0 };
}

export { EventType };
