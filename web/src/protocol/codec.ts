// Binary config codec, byte-for-byte identical to firmware/desk_controller/config_codec.h (little-endian, CRC-16/CCITT-FALSE).
import { ActionType, CONFIG_BYTES, CONFIG_BYTES_V1, CONFIG_BYTES_V2, CONFIG_BYTES_V3, CONFIG_BYTES_V4, CONFIG_BYTES_V5, DEFAULT_CONTRAST, PRAYER_OFF, FORMAT_VERSION, NUM_TEXTS, KnobTurn, MACRO_STEPS, NUM_KEYS, NUM_MACROS } from './ids';

export interface Action { type: number; param: number }
export interface KeyBinding { press: Action; hold: Action }
export interface Macro { n: number; steps: Action[] }
export interface KnobCtx { turn: number; step: number; push: Action }
export interface Config {
  version: number; holdMs: number; swingMs: number;
  acDefaultTemp: number; acMinTemp: number; acMaxTemp: number; sleepSec: number;
  keys: KeyBinding[]; macros: Macro[]; knob: KnobCtx[];
  texts: string[];                       // 8 slots used by Open app / Type text / Show message (printable ASCII, max 24)
  contrast: number;                      // OLED contrast 0-255
  rotate180: number;                     // 1 = screen rotated 180 degrees
  /** 0 = knob follows the last-pressed appliance, 1-3 = locked to fan / AC / light, 4 = fixed actions below */
  knobMode: number; knobCw: Action; knobCcw: Action; knobPush: Action;
  /** Widgets the cycle key steps through (0 = empty slot, 1-5 = widget id), clock options, and the five prayer times (minutes after midnight, 0xFFFF = not shown). */
  widgets: number[]; clock24: number; clockSeconds: number; prayers: number[];
}
const TEXT_MAX = 24;

export class CodecError extends Error {
  constructor(public code: number, message: string) { super(message); }
}

export function crc16(d: Uint8Array): number {
  let c = 0xffff;
  for (const x of d) {
    c ^= x << 8;
    for (let b = 0; b < 8; b++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

export function actionValid(a: Action): boolean {
  switch (a.type) {
    case ActionType.None: case ActionType.FanPower: case ActionType.FanBoost: case ActionType.FanOffIfOn:
    case ActionType.AcToggle: case ActionType.AcOff: case ActionType.AcSwingPulse: case ActionType.LightPower: case ActionType.LightCt:
      return true;
    case ActionType.FanSpeed: return a.param >= 1 && a.param <= 5;
    case ActionType.AcOn: return a.param === 0 || a.param === 1;
    case ActionType.Macro: return a.param >= 0 && a.param < NUM_MACROS;
    case ActionType.KeyCombo: { const key = a.param & 0xff, mod = (a.param >> 8) & 0xff; return a.param >= 0 && key >= 0x04 && key <= 0x73 && mod <= 0x0f; }
    case ActionType.Media: return a.param >= 1 && a.param <= 7;
    case ActionType.OpenApp: case ActionType.TypeText: case ActionType.TypeSecret: return a.param >= 0 && a.param < NUM_TEXTS;
    case ActionType.ShowWidget: { const id = a.param & 0xff, sec = (a.param >> 8) & 0xff; return a.param >= 0 && id >= 1 && id <= 7 && sec <= 60; }
    case ActionType.CycleWidgets: return Number.isInteger(a.param) && a.param >= 0 && a.param <= 60;
    case ActionType.SetTarget: return Number.isInteger(a.param) && a.param >= 0 && a.param <= 3;
    case ActionType.FanToggle: return Number.isInteger(a.param) && a.param >= 1 && a.param <= 5;
    case ActionType.Countdown: return Number.isInteger(a.param) && a.param >= 0 && a.param <= 180;
    case ActionType.PlayAnimation: return Number.isInteger(a.param) && a.param >= 0 && a.param <= 60;
    case ActionType.ShowMessage: { const slot = a.param & 0xff, sec = (a.param >> 8) & 0xff; return a.param >= 0 && slot < NUM_TEXTS && sec >= 1 && sec <= 30; }
    default: return false;
  }
}

/** Returns an error description, or null when the config is valid (same rules as the firmware). */
export function validateConfig(c: Config): string | null {
  if (c.holdMs < 200 || c.holdMs > 5000) return 'hold time must be 200-5000 ms';
  if (c.swingMs < 0 || c.swingMs > 60000) return 'swing time must be 0-60000 ms';
  if (c.acMinTemp < 16 || c.acMaxTemp > 30 || c.acMinTemp > c.acMaxTemp) return 'AC temperature range must be within 16-30';
  if (c.acDefaultTemp < c.acMinTemp || c.acDefaultTemp > c.acMaxTemp) return 'AC default temperature outside range';
  if (c.sleepSec < 0 || c.sleepSec > 3600) return 'display timeout must be 0-3600 s';
  if (!Number.isInteger(c.contrast) || c.contrast < 0 || c.contrast > 255) return 'contrast must be 0-255';
  if (c.rotate180 !== 0 && c.rotate180 !== 1) return 'rotate must be 0 or 1';
  if (!Number.isInteger(c.knobMode) || c.knobMode < 0 || c.knobMode > 4) return 'knob mode must be 0-4';
  if (!Array.isArray(c.widgets) || c.widgets.length !== 3 || c.widgets.some((w) => !Number.isInteger(w) || w < 0 || w > 7)) return 'widget slots must be 0-5';
  if ((c.clock24 !== 0 && c.clock24 !== 1) || (c.clockSeconds !== 0 && c.clockSeconds !== 1)) return 'clock options must be 0 or 1';
  if (!Array.isArray(c.prayers) || c.prayers.length !== 5 || c.prayers.some((p) => !Number.isInteger(p) || (p !== PRAYER_OFF && (p < 0 || p > 1439)))) return 'prayer times must be 00:00-23:59 or off';
  if (!actionValid(c.knobCw) || !actionValid(c.knobCcw) || !actionValid(c.knobPush)) return 'invalid knob action';
  if (c.keys.length !== NUM_KEYS || c.macros.length !== NUM_MACROS || c.knob.length !== 3) return 'wrong table sizes';
  for (const k of c.keys) if (!actionValid(k.press) || !actionValid(k.hold)) return 'invalid key action';
  for (const m of c.macros) {
    if (m.n < 0 || m.n > MACRO_STEPS || m.steps.length !== MACRO_STEPS) return 'invalid macro';
    for (const s of m.steps) if (!actionValid(s)) return 'invalid macro step';
  }
  if (!Array.isArray(c.texts) || c.texts.length !== NUM_TEXTS) return 'wrong table sizes';
  for (const t of c.texts) {
    if (t.length > TEXT_MAX) return `text is ${t.length - TEXT_MAX} characters too long (max ${TEXT_MAX})`;
    for (const ch of t) if (ch < ' ' || ch > '~') return 'text can only contain printable US keyboard characters';
  }
  for (const k of c.knob) {
    if (k.turn < KnobTurn.None || k.turn > KnobTurn.LightBrightness) return 'invalid knob turn';
    if (k.step === 0 || k.step < -5 || k.step > 5) return 'knob step must be -5..5, not 0';
    if (!actionValid(k.push)) return 'invalid knob push action';
  }
  return null;
}

export function encodeConfig(c: Config): Uint8Array {
  const out = new Uint8Array(CONFIG_BYTES);
  let n = 0;
  const u8 = (v: number) => { out[n++] = v & 0xff; };
  const u16 = (v: number) => { out[n++] = v & 0xff; out[n++] = (v >> 8) & 0xff; };
  const act = (a: Action) => { u8(a.type); u16(a.param); };
  u8(FORMAT_VERSION); u8(c.version);
  u16(c.holdMs); u16(c.swingMs);
  u8(c.acDefaultTemp); u8(c.acMinTemp); u8(c.acMaxTemp);
  u16(c.sleepSec);
  for (const k of c.keys) { act(k.press); act(k.hold); }
  for (const m of c.macros) { u8(m.n); for (const s of m.steps) act(s); }
  for (const k of c.knob) { u8(k.turn); u8(k.step); act(k.push); }
  for (const t of c.texts) { u8(t.length); for (let i = 0; i < TEXT_MAX; i++) u8(i < t.length ? t.charCodeAt(i) : 0); }
  u8(c.contrast); u8(c.rotate180);
  u8(c.knobMode); act(c.knobCw); act(c.knobCcw); act(c.knobPush);
  for (const w of c.widgets) u8(w);
  u8(c.clock24); u8(c.clockSeconds);
  for (const p of c.prayers) u16(p);
  u16(crc16(out.subarray(0, n)));
  if (n !== CONFIG_BYTES) throw new Error(`encoder wrote ${n} bytes, expected ${CONFIG_BYTES}`);
  return out;
}

export function decodeConfig(bytes: Uint8Array): Config {
  if (bytes.length !== CONFIG_BYTES && bytes.length !== CONFIG_BYTES_V5 && bytes.length !== CONFIG_BYTES_V4 && bytes.length !== CONFIG_BYTES_V3 && bytes.length !== CONFIG_BYTES_V2 && bytes.length !== CONFIG_BYTES_V1) throw new CodecError(6, `wrong length ${bytes.length}, expected ${CONFIG_BYTES}`);
  const want = bytes[bytes.length - 2] | (bytes[bytes.length - 1] << 8);
  if (crc16(bytes.subarray(0, bytes.length - 2)) !== want) throw new CodecError(1, 'CRC mismatch');
  let n = 0;
  const u8 = () => bytes[n++];
  const u16 = () => { const v = bytes[n] | (bytes[n + 1] << 8); n += 2; return v; };
  const i16 = () => { const v = u16(); return v >= 0x8000 ? v - 0x10000 : v; };
  const i8 = () => { const v = u8(); return v >= 0x80 ? v - 0x100 : v; };
  const act = (): Action => ({ type: u8(), param: i16() });
  const fv = u8();
  if (fv < 1 || fv > FORMAT_VERSION) throw new CodecError(5, 'unknown format version');
  if (bytes.length !== (fv === 1 ? CONFIG_BYTES_V1 : fv === 2 ? CONFIG_BYTES_V2 : fv === 3 ? CONFIG_BYTES_V3 : fv === 4 ? CONFIG_BYTES_V4 : fv === 5 ? CONFIG_BYTES_V5 : CONFIG_BYTES)) throw new CodecError(6, 'length does not match the format version');
  const storedTexts = fv === 1 ? 0 : fv === 2 ? 4 : NUM_TEXTS;
  const c: Config = {
    version: u8(), holdMs: u16(), swingMs: u16(), acDefaultTemp: u8(), acMinTemp: u8(), acMaxTemp: u8(), sleepSec: u16(),
    keys: [], macros: [], knob: [], texts: [], contrast: DEFAULT_CONTRAST, rotate180: 0,
    knobMode: 0, knobCw: { type: 0, param: 0 }, knobCcw: { type: 0, param: 0 }, knobPush: { type: 0, param: 0 },
    widgets: [1, 4, 5], clock24: 1, clockSeconds: 0, prayers: [PRAYER_OFF, PRAYER_OFF, PRAYER_OFF, PRAYER_OFF, PRAYER_OFF],
  };
  for (let i = 0; i < NUM_KEYS; i++) c.keys.push({ press: act(), hold: act() });
  for (let m = 0; m < NUM_MACROS; m++) {
    const count = u8(); const steps: Action[] = [];
    for (let s = 0; s < MACRO_STEPS; s++) steps.push(act());
    c.macros.push({ n: count, steps });
  }
  for (let k = 0; k < 3; k++) c.knob.push({ turn: u8(), step: i8(), push: act() });
  for (let t = 0; t < NUM_TEXTS; t++) {
    if (t >= storedTexts) { c.texts.push(''); continue; }
    const len = u8(); const raw = bytes.subarray(n, n + TEXT_MAX); n += TEXT_MAX;
    if (len > TEXT_MAX || raw.subarray(len).some((x) => x !== 0)) throw new CodecError(4, 'invalid text slot');
    c.texts.push(String.fromCharCode(...raw.subarray(0, len)));
  }
  if (fv >= 4) { c.contrast = u8(); c.rotate180 = u8(); }
  if (fv >= 5) { c.knobMode = u8(); c.knobCw = act(); c.knobCcw = act(); c.knobPush = act(); }
  if (fv >= 6) { c.widgets = [u8(), u8(), u8()]; c.clock24 = u8(); c.clockSeconds = u8(); c.prayers = [u16(), u16(), u16(), u16(), u16()]; }
  const err = validateConfig(c);
  if (err) throw new CodecError(4, err);
  return c;
}

/** Split a config blob into write chunks: [index][total][payload]. Chunk payloads are at most `payload` bytes. */
export function chunkConfig(blob: Uint8Array, payload = 100): Uint8Array[] {
  const total = Math.ceil(blob.length / payload);
  const out: Uint8Array[] = [];
  for (let i = 0; i < total; i++) {
    const part = blob.subarray(i * payload, (i + 1) * payload);
    const ch = new Uint8Array(2 + part.length);
    ch[0] = i; ch[1] = total; ch.set(part, 2);
    out.push(ch);
  }
  return out;
}

export function toHex(b: Uint8Array): string { return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); }
export function fromHex(h: string): Uint8Array {
  const clean = h.replace(/\s+/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}
