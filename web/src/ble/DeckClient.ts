// The only code that talks GATT. UI code uses this class and never touches Web Bluetooth directly.
import { chunkConfig, decodeConfig, encodeConfig, type Config } from '../protocol/codec';
import { ANIM_UUID, COMMAND_UUID, CONFIG_UUID, DISPLAY_UUID, EVENTS_UUID, Command as Cmd, EventType, SERVICE_UUID, STATE_UUID, type Command } from '../protocol/ids';
import { compareVersions, crc32 } from '../firmware/image';
import { parseEvent, parseState, type DeckEvent, type DeviceState } from '../protocol/messages';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface BluetoothLike { requestDevice(options: RequestDeviceOptions): Promise<BluetoothDevice>; getDevices?(): Promise<BluetoothDevice[]> }

const toBytes = (v: DataView) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The settings channels need a paired link (passkey shown on the board). A refused read/write usually means the old, code-less pairing is still remembered. */
export const PAIRING_HINT = 'The board asks for a pairing code. Windows Settings > Bluetooth & devices: remove remotwa, switch the board off and on, press Connect and pick remotwa again. When Windows asks for a code, type the 6 digits shown on the board\'s screen.';
export const looksLikePairingError = (m: string) => /authenticat|authoriz|permission|not permitted|insufficient|encrypt|security|pairing/i.test(m);
const STUCK_HINT = 'Try: turn the board off and on, then in Windows Settings > Bluetooth & devices remove remotwa and pair it again (Windows keeps an old copy of the board\'s services after a firmware update), then reload this page and press Connect.';

export class DeckClient {
  private device: BluetoothDevice | null = null;
  private cfgChr?: BluetoothRemoteGATTCharacteristic;
  private animChr?: BluetoothRemoteGATTCharacteristic;     // absent on firmware older than 0.5.0
  private dispChr?: BluetoothRemoteGATTCharacteristic;     // absent on firmware older than 0.4.0
  private cmdChr?: BluetoothRemoteGATTCharacteristic;
  private evChr?: BluetoothRemoteGATTCharacteristic;
  private stChr?: BluetoothRemoteGATTCharacteristic;
  private wantConnected = false;
  private eventListeners = new Set<(e: DeckEvent) => void>();
  private stateListeners = new Set<(s: DeviceState) => void>();
  private statusListeners = new Set<(s: ConnectionStatus, detail?: string) => void>();
  status: ConnectionStatus = 'disconnected';

  constructor(private bluetooth: BluetoothLike | undefined = typeof navigator !== 'undefined' ? navigator.bluetooth : undefined,
              private reconnectDelaysMs: number[] = [1000, 2000, 4000, 8000, 8000]) {}

  /** Name the browser reports for the connected board (for the connection panel). */
  get deviceName(): string | null {
    if (this.gapName) return this.gapName;
    const n = this.device?.name;                         // Windows sometimes reports "Unknown or Unsupported Device (MAC)" for a board it has cached
    return n && !/^unknown/i.test(n) ? n : this.device ? 'remotwa' : null;
  }
  private gapName: string | null = null;

  static isSupported(): boolean { return typeof navigator !== 'undefined' && !!navigator.bluetooth; }

  onEvent(fn: (e: DeckEvent) => void) { this.eventListeners.add(fn); return () => this.eventListeners.delete(fn); }
  onState(fn: (s: DeviceState) => void) { this.stateListeners.add(fn); return () => this.stateListeners.delete(fn); }
  onStatus(fn: (s: ConnectionStatus, detail?: string) => void) { this.statusListeners.add(fn); return () => this.statusListeners.delete(fn); }
  private setStatus(s: ConnectionStatus, detail?: string) { this.status = s; this.statusListeners.forEach((f) => f(s, detail)); }

  /** Must be called from a user gesture (button click): shows the browser's device chooser. */
  async connect(): Promise<void> {
    if (!this.bluetooth) throw new Error('Web Bluetooth is not available in this browser (use Chrome or Edge on localhost)');
    this.setStatus('connecting');
    try {
      this.device = await this.bluetooth.requestDevice({ filters: [{ services: [SERVICE_UUID] }], optionalServices: ['generic_access'] });
      this.device.addEventListener('gattserverdisconnected', this.onGattDisconnected);
      this.wantConnected = true;
      await this.openGatt();
      this.setStatus('connected');
    } catch (e) {
      this.wantConnected = false;
      try { this.device?.gatt?.disconnect(); } catch { /* ignore */ }      // do not leave the board held by a half-open link
      const msg = e instanceof Error ? e.message : String(e);
      const withHint = looksLikePairingError(msg) && !msg.includes(PAIRING_HINT) ? `${msg} ${PAIRING_HINT}` : msg;
      this.setStatus('disconnected', withHint);
      throw withHint === msg ? e : new Error(withHint);
    }
  }

  /** Reconnect on page load without the chooser, to a remotwa the user already allowed. Returns false when not possible (never throws). */
  autoConnectNote = '';                 // why the last autoConnect did not connect (shown in the log)
  async autoConnect(timeoutMs = 15000): Promise<boolean> {
    const ok = await this.autoConnectInner(timeoutMs);
    console.info('[remotwa] auto-connect:', ok ? 'connected' : this.autoConnectNote || 'skipped');
    return ok;
  }
  /** Chrome on Windows can only reconnect to a remembered device it has just seen advertising. Resolves true when seen. */
  private async waitForAdvertisement(dev: BluetoothDevice, ms: number): Promise<boolean> {
    const d = dev as BluetoothDevice & { watchAdvertisements?: (o?: { signal?: AbortSignal }) => Promise<void> };
    if (typeof d.watchAdvertisements !== 'function') return true;          // cannot wait; just try to connect
    const ac = new AbortController();
    try {
      return await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), ms);
        dev.addEventListener('advertisementreceived', () => { clearTimeout(timer); resolve(true); }, { once: true });
        d.watchAdvertisements!({ signal: ac.signal }).catch(() => { clearTimeout(timer); resolve(true); });   // API refused: fall back to a direct connect
      });
    } finally { ac.abort(); }
  }

  private async autoConnectInner(timeoutMs: number): Promise<boolean> {
    if (!this.bluetooth?.getDevices) { this.autoConnectNote = 'this browser cannot reconnect silently (navigator.bluetooth.getDevices is missing; in Chrome/Edge open chrome://flags/#enable-web-bluetooth-new-permissions-backend, enable it, restart the browser)'; return false; }
    if (this.status !== 'disconnected') return false;
    let all: BluetoothDevice[];
    try { all = await this.bluetooth.getDevices(); } catch (e) { this.autoConnectNote = `could not list allowed devices: ${e instanceof Error ? e.message : String(e)}`; return false; }
    if (all.length === 0) { this.autoConnectNote = 'no allowed device remembered; click Connect once'; return false; }
    // Windows may report a different cached name for a device it also paired as a keyboard, so try every allowed
    // device (remotwa-named first); the one that has our service is the right one.
    const candidates = [...all].sort((x, y) => Number(y.name === 'remotwa') - Number(x.name === 'remotwa'));
    const errors: string[] = [];
    for (const dev of candidates) {
      this.setStatus('connecting');
      this.device = dev;
      dev.addEventListener('gattserverdisconnected', this.onGattDisconnected);
      this.wantConnected = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        if (!(await this.waitForAdvertisement(dev, 8000))) throw new Error('the board is not advertising (is it on and in range?)');
        await Promise.race([this.openGatt(), new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`no answer after ${timeoutMs / 1000} s (is the board on and in range?)`)), timeoutMs); })]);
        this.setStatus('connected');
        return true;
      } catch (e) {
        errors.push(`"${dev.name ?? 'unnamed'}": ${e instanceof Error ? e.message : String(e)}`);
        try { dev.gatt?.disconnect(); } catch { /* ignore */ }
        dev.removeEventListener('gattserverdisconnected', this.onGattDisconnected);
        this.wantConnected = false;
      } finally { clearTimeout(timer); }
    }
    this.autoConnectNote = `could not connect to the ${all.length} remembered device(s): ${errors.join('; ')}`;
    this.setStatus('disconnected');
    return false;
  }

  /** Runs one connection step; a step that never answers becomes a clear error instead of an endless "Connecting". */
  /** Multiplier for the step timeouts (tests shrink it). */
  timeoutScale = 1;
  private step<T>(what: string, p: Promise<T>, msBase: number): Promise<T> {
    const ms = msBase * this.timeoutScale;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`The board did not answer while ${what} (waited ${Math.round(msBase / 1000)} s). ${STUCK_HINT}`)), ms); });
    return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
  }

  private async openGatt(): Promise<void> {
    const server = await this.step('connecting', this.device!.gatt!.connect(), 20000);
    const svc = await this.step('finding the remotwa service', server.getPrimaryService(SERVICE_UUID), 10000);
    this.cfgChr = await this.step('finding the settings channel', svc.getCharacteristic(CONFIG_UUID), 10000);
    this.cmdChr = await this.step('finding the command channel', svc.getCharacteristic(COMMAND_UUID), 10000);
    this.evChr = await this.step('finding the event channel', svc.getCharacteristic(EVENTS_UUID), 10000);
    this.stChr = await this.step('finding the status channel', svc.getCharacteristic(STATE_UUID), 10000);
    // Newer features are optional: an older firmware, or Windows' cached copy of one, simply lacks them. They must never block connecting.
    const optional = (uuid: string) => this.step('looking for an optional feature', svc.getCharacteristic(uuid), 4000).catch(() => undefined);
    this.dispChr = await optional(DISPLAY_UUID);
    this.animChr = await optional(ANIM_UUID);
    // The name the board itself advertises (Generic Access > Device Name); best effort, never blocks connecting.
    this.gapName = null;
    try {
      const ga = await this.step('reading the device name', server.getPrimaryService('generic_access'), 3000);
      const v = await this.step('reading the device name', (await ga.getCharacteristic('gap.device_name' as BluetoothCharacteristicUUID)).readValue(), 3000);
      const t = new TextDecoder().decode(v).replace(/\0+$/, '').trim();
      if (/^[\x20-\x7e]{1,32}$/.test(t)) this.gapName = t;
    } catch { /* the name is cosmetic */ }
    this.fwVersion = null;
    this.evChr.addEventListener('characteristicvaluechanged', this.onEventValue);
    this.stChr.addEventListener('characteristicvaluechanged', this.onStateValue);
    await this.step('turning on notifications', this.evChr.startNotifications(), 10000);
    await this.step('turning on notifications', this.stChr.startNotifications(), 10000);
  }

  private onEventValue = (ev: Event) => {
    const v = (ev.target as BluetoothRemoteGATTCharacteristic).value;
    if (v) {
      const e = parseEvent(toBytes(v)); if (e.kind === 'version') this.fwVersion = e.text;
      this.eventListeners.forEach((f) => f(e));
      // Firmware 0.8.1+ puts the version inside the ack of the version request (one notification instead of two): announce it as a version event too.
      if (e.kind === 'commandAck' && e.version) { this.fwVersion = e.version; const ve: DeckEvent = { kind: 'version', text: e.version }; this.eventListeners.forEach((f) => f(ve)); }
    }
  };
  private onStateValue = (ev: Event) => {
    const v = (ev.target as BluetoothRemoteGATTCharacteristic).value;
    if (v) { try { const s = parseState(toBytes(v)); this.stateListeners.forEach((f) => f(s)); } catch { /* ignore malformed packet */ } }
  };

  private onGattDisconnected = () => {
    if (!this.wantConnected) { this.setStatus('disconnected'); return; }
    void this.reconnect();
  };

  private async reconnect(): Promise<void> {
    for (let i = 0; i < this.reconnectDelaysMs.length && this.wantConnected; i++) {
      this.setStatus('reconnecting', `attempt ${i + 1} of ${this.reconnectDelaysMs.length}`);
      await sleep(this.reconnectDelaysMs[i]);
      if (!this.wantConnected) return;
      try { await this.openGatt(); this.setStatus('connected'); return; } catch { /* try again */ }
    }
    this.wantConnected = false;
    this.setStatus('disconnected', 'connection lost; press Connect to try again');
  }

  disconnect(): void {
    this.wantConnected = false;
    if (this.device?.gatt?.connected) this.device.gatt.disconnect(); else this.setStatus('disconnected');
  }

  private need<T>(c: T | undefined): T { if (!c) throw new Error('not connected'); return c; }

  async readConfig(): Promise<Config> { return decodeConfig(toBytes(await this.need(this.cfgChr).readValue())); }
  async readState(): Promise<DeviceState> { return parseState(toBytes(await this.need(this.stChr).readValue())); }

  private waitFor<T extends DeckEvent>(pred: (e: DeckEvent) => e is T, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const off = this.onEvent((e) => { if (pred(e)) { clearTimeout(timer); off(); resolve(e); } });
      const timer = setTimeout(() => { off(); reject(new Error('timed out waiting for the device')); }, ms);
    });
  }

  /** Writes the config (chunked) and returns the device's result code (0 = accepted; applied live, NOT saved). */
  async writeConfig(cfg: Config, chunkPayload = 100): Promise<number> {
    const chr = this.need(this.cfgChr);
    const result = this.waitFor((e): e is Extract<DeckEvent, { kind: 'configResult' }> => e.kind === 'configResult', 4000);
    result.catch(() => undefined);
    for (const ch of chunkConfig(encodeConfig(cfg), chunkPayload)) await chr.writeValueWithResponse(ch as BufferSource);
    return (await result).code;
  }

  get hasDisplay(): boolean { return !!this.dispChr; }

  /** Reads the scene program the board is showing right now (saved scene, a live preview, or the built-in default). */
  async readDisplay(): Promise<Uint8Array> { return toBytes(await this.need(this.dispChr).readValue()); }

  /** Writes a compiled scene (chunked). Returns the device result code (0 = accepted and shown live, NOT saved). */
  async writeDisplay(program: Uint8Array, chunkPayload = 100): Promise<number> {
    const chr = this.need(this.dispChr);
    const result = this.waitFor((e): e is Extract<DeckEvent, { kind: 'displayResult' }> => e.kind === 'displayResult', 4000);
    result.catch(() => undefined);
    for (const ch of chunkConfig(program, chunkPayload)) await chr.writeValueWithResponse(ch as BufferSource);
    return (await result).code;
  }

  /** Asks the board for its OLED frame buffer (1024 bytes: 8 pages of 128 columns, bit 0 = top pixel of the page). */
  async captureScreen(): Promise<Uint8Array> {
    const chr = this.need(this.cmdChr);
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
      chr.writeValueWithResponse(new Uint8Array([Cmd.Capture]) as BufferSource).catch((err) => { clearTimeout(timer); off(); reject(err); });
    });
  }

  get hasAnimation(): boolean { return !!this.animChr; }

  /** Reads what animation the board holds and how it is played. */
  async readAnimationInfo(): Promise<AnimInfo> { return parseAnimInfo(toBytes(await this.need(this.animChr).readValue())); }

  /** Uploads an animation file. Resolves with the board's status (0 = stored). Nothing changes on the board unless the whole file arrives and validates. */
  async uploadAnimation(file: Uint8Array, onProgress?: (sent: number, total: number) => void, chunk = 240): Promise<number> {
    const chr = this.need(this.animChr);
    const begin = await this.command(Cmd.AnimBegin, [file.length & 255, (file.length >> 8) & 255, (file.length >> 16) & 255, (file.length >>> 24) & 255], 8000);
    if (begin !== 0) return begin;
    try {
      for (let seq = 0, off = 0; off < file.length; seq++, off += chunk) {
        const part = file.subarray(off, off + chunk); const buf = new Uint8Array(2 + part.length);
        buf[0] = seq & 255; buf[1] = seq >> 8; buf.set(part, 2);
        await chr.writeValueWithResponse(buf as BufferSource);
        if (seq % 16 === 0) onProgress?.(off, file.length);
      }
    } catch (e) { await this.command(Cmd.AnimDelete, [1], 8000).catch(() => undefined); throw e; }   // argument 1 = cancel the upload only; the stored animation is untouched until END validates the new file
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
  /** True when this board's firmware can install an update sent over Bluetooth (0.8.0 or newer) and has the shared upload channel. */
  get canUpdateFirmware(): boolean { return !!this.animChr && this.fwVersion !== null && compareVersions(this.fwVersion, '0.8.0') >= 0; }
  /** Firmware version string last reported by the board ("0.8.0"), or null while unknown. */
  fwVersion: string | null = null;
  /**
   * Sends a firmware image over Bluetooth. Resolves with the board's status (0 = verified and installed; the board then restarts and the link drops).
   * The running firmware is untouched unless the whole image arrives, its checksum matches and the board accepts it.
   */
  async uploadFirmware(image: Uint8Array, onProgress?: (sent: number, total: number) => void, chunk = 240): Promise<number> {
    const chr = this.need(this.animChr); const crc = crc32(image); const n = image.length;
    const begin = await this.command(Cmd.FwBegin, [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255, crc & 255, (crc >>> 8) & 255, (crc >>> 16) & 255, (crc >>> 24) & 255], 15000);
    if (begin !== 0) return begin;
    try {
      for (let seq = 0, off = 0; off < n; seq++, off += chunk) {
        const part = image.subarray(off, off + chunk); const buf = new Uint8Array(2 + part.length);
        buf[0] = seq & 255; buf[1] = seq >> 8; buf.set(part, 2);
        await chr.writeValueWithResponse(buf as BufferSource);
        if (seq % 32 === 0) onProgress?.(off, n);
      }
    } catch (e) { await this.command(Cmd.FwAbort, [], 5000).catch(() => undefined); throw e; }
    onProgress?.(n, n);
    return this.command(Cmd.FwEnd, [], 40000);
  }
  deleteAnimation(): Promise<number> { return this.command(Cmd.AnimDelete, []); }

  /** Sends a command (with optional arguments) and returns the ack status (0 = ok). */
  async command(op: Command, args: number[] = [], timeoutMs = 4000): Promise<number> {
    const chr = this.need(this.cmdChr);
    const ack = this.waitFor((e): e is Extract<DeckEvent, { kind: 'commandAck' }> => e.kind === 'commandAck' && e.op === op, timeoutMs);
    ack.catch(() => undefined);
    await chr.writeValueWithResponse(new Uint8Array([op, ...args]) as BufferSource);
    return (await ack).status;
  }
}

export interface AnimInfo { present: boolean; frames: number; fps: number; mode: number; idleSec: number; bytes: number }
export function parseAnimInfo(b: Uint8Array): AnimInfo {
  if (b.length < 11) throw new Error('unexpected animation info');
  return { present: b[0] === 1, frames: b[1] | (b[2] << 8), fps: b[3], mode: b[4], idleSec: b[5] | (b[6] << 8), bytes: (b[7] | (b[8] << 8) | (b[9] << 16) | (b[10] << 24)) >>> 0 };
}

export { EventType };
