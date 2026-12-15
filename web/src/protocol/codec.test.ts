import { describe, expect, it } from 'vitest';
import { chunkConfig, CodecError, crc16, decodeConfig, encodeConfig, fromHex, toHex, validateConfig } from './codec';
import { ActionType, CONFIG_BYTES, CONFIG_BYTES_V1, CONFIG_BYTES_V2, CONFIG_BYTES_V3, CONFIG_BYTES_V4, CONFIG_BYTES_V5, KnobTurn } from './ids';
import { DEFAULT_COMBO, comboParam, MOD } from '../devices/keyboard';
import { parseEvent, parseState } from './messages';

// Default config exactly as printed by the real board (firmware 0.2.0, serial command `d`): format 1, 134 bytes, no text slots.
const GOLDEN = '0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914';

describe('codec against firmware bytes', () => {
  it('golden vector has the expected size and a valid CRC', () => {
    const b = fromHex(GOLDEN);
    expect(b.length).toBe(CONFIG_BYTES_V1);
    expect(crc16(b.subarray(0, b.length - 2))).toBe(b[b.length - 2] | (b[b.length - 1] << 8));
  });
  it('decodes the firmware default config', () => {
    const c = decodeConfig(fromHex(GOLDEN));
    expect(c).toMatchObject({ version: 1, holdMs: 800, swingMs: 6000, acDefaultTemp: 27, acMinTemp: 16, acMaxTemp: 30, sleepSec: 30 });
    expect(c.keys[4].press).toEqual({ type: ActionType.FanPower, param: 0 });
    expect(c.keys[5].press.type).toBe(ActionType.AcToggle);
    expect(c.keys[6].press.type).toBe(ActionType.LightPower);
    expect(c.keys[7].press).toEqual({ type: ActionType.Macro, param: 0 });
    expect(c.keys[7].hold).toEqual({ type: ActionType.Macro, param: 1 });
    for (const i of [0, 1, 2, 3, 8]) expect(c.keys[i].press.type).toBe(ActionType.None);
    expect(c.macros[0].n).toBe(2);
    expect(c.macros[0].steps[0]).toEqual({ type: ActionType.FanSpeed, param: 2 });
    expect(c.macros[0].steps[1]).toEqual({ type: ActionType.AcOn, param: 1 });
    expect(c.knob[0]).toMatchObject({ turn: KnobTurn.FanSpeed, step: 1 });
    expect(c.knob[2].push.type).toBe(ActionType.LightCt);
  });
  it('migrates a format-1 config: decodes with empty text slots and re-encodes as format 6', () => {
    const c = decodeConfig(fromHex(GOLDEN));
    expect(c.texts).toEqual(Array(8).fill(''));
    const v2 = encodeConfig(c);
    expect(v2.length).toBe(CONFIG_BYTES); expect(v2[0]).toBe(6); expect(c.contrast).toBe(207); expect(c.rotate180).toBe(0);
    expect(decodeConfig(v2)).toEqual(c);
  });
  it('rejects a format-1 header on a format-2 sized blob and vice versa', () => {
    const v2 = encodeConfig(decodeConfig(fromHex(GOLDEN)));
    const bad = v2.slice(); bad[0] = 1; const c = crc16(bad.subarray(0, bad.length - 2)); bad[bad.length - 2] = c & 255; bad[bad.length - 1] = c >> 8;
    expect(() => decodeConfig(bad)).toThrow(CodecError);
  });
});

describe('codec round trip and rejection', () => {
  const base = () => decodeConfig(fromHex(GOLDEN));
  it('round-trips a modified config including a negative knob step', () => {
    const c = base();
    c.keys[0].press = { type: ActionType.FanSpeed, param: 5 };
    c.knob[2].step = -3; c.holdMs = 1200; c.sleepSec = 0; c.version = 7;
    expect(decodeConfig(encodeConfig(c))).toEqual(c);
  });
  it('rejects a flipped bit (CRC)', () => {
    const b = fromHex(GOLDEN); b[20] ^= 1;
    expect(() => decodeConfig(b)).toThrowError(CodecError);
    try { decodeConfig(b); } catch (e) { expect((e as CodecError).code).toBe(1); }
  });
  it('rejects wrong lengths', () => {
    const b = fromHex(GOLDEN);
    expect(() => decodeConfig(b.subarray(0, 133))).toThrowError(/length/);
    expect(() => decodeConfig(new Uint8Array(135))).toThrowError(/length/);
  });
  it('rejects invalid values with the same rules as the firmware', () => {
    const cases: Array<(c: ReturnType<typeof base>) => void> = [
      (c) => { c.keys[4].press = { type: ActionType.FanSpeed, param: 9 }; },
      (c) => { c.keys[4].press = { type: 99, param: 0 }; },
      (c) => { c.holdMs = 10; },
      (c) => { c.knob[0].step = 0; },
      (c) => { c.acMinTemp = 20; c.acDefaultTemp = 18; },
      (c) => { c.keys[0].press = { type: ActionType.Macro, param: 4 }; },
      (c) => { c.sleepSec = 4000; },
    ];
    for (const mutate of cases) { const c = base(); mutate(c); expect(validateConfig(c)).not.toBeNull(); }
  });
  it('rejects an unknown format version even with a correct CRC', () => {
    const b = fromHex(GOLDEN); b[0] = 2;
    const crc = crc16(b.subarray(0, b.length - 2)); b[b.length - 2] = crc & 0xff; b[b.length - 1] = crc >> 8;
    expect(() => decodeConfig(b)).toThrowError(/format/);
  });
});

describe('chunking', () => {
  it('splits into indexed chunks that reassemble to the original', () => {
    const blob = fromHex(GOLDEN);
    const chunks = chunkConfig(blob, 100);
    expect(chunks.length).toBe(2);
    expect(chunks.map((c) => [c[0], c[1]])).toEqual([[0, 2], [1, 2]]);
    const joined = new Uint8Array(chunks.flatMap((c) => Array.from(c.subarray(2))));
    expect(toHex(joined)).toBe(GOLDEN);
  });
  it('works with tiny and exact-size payloads', () => {
    const blob = fromHex(GOLDEN);
    expect(chunkConfig(blob, 134).length).toBe(1);
    expect(chunkConfig(blob, 20).length).toBe(7);
  });
});

describe('messages', () => {
  it('parses a state packet', () => {
    const s = parseState(Uint8Array.from([1, 3, 1, 27, 0, 2, 78, 0x2c, 0x0f, 1, 4, 0]));
    expect(s).toMatchObject({ fanOn: true, fanSpeed: 3, acOn: true, acTemp: 27, lightOn: false, target: 2, batteryPct: 78, batteryMv: 3884, displayAsleep: true, configVersion: 4 });
  });
  it('rejects a short state packet', () => { expect(() => parseState(new Uint8Array(5))).toThrow(); });
  it('parses events', () => {
    expect(parseEvent(Uint8Array.from([1, 4]))).toEqual({ kind: 'keyDown', key: 4 });
    expect(parseEvent(Uint8Array.from([4, 0xff]))).toEqual({ kind: 'knob', delta: -1 });
    expect(parseEvent(Uint8Array.from([4, 1]))).toEqual({ kind: 'knob', delta: 1 });
    expect(parseEvent(new TextEncoder().encode('\x06fan ON'))).toEqual({ kind: 'irSent', label: 'fan ON' });
    expect(parseEvent(Uint8Array.from([0x10, 1, 2]))).toEqual({ kind: 'configResult', code: 1, version: 2 });
    expect(parseEvent(Uint8Array.from([0x12, 0, 2, 0]))).toEqual({ kind: 'version', text: '0.2.0' });
    expect(parseEvent(Uint8Array.from([0x11, 4, 0]))).toEqual({ kind: 'commandAck', op: 4, status: 0 });                       // older firmware: plain ack
    expect(parseEvent(Uint8Array.from([0x11, 4, 0, 0, 8, 1]))).toEqual({ kind: 'commandAck', op: 4, status: 0, version: '0.8.1' });   // 0.8.1+: version inside the ack
    expect(parseEvent(Uint8Array.from([0x77]))).toMatchObject({ kind: 'unknown' });
  });
});

describe('keyboard actions and text slots', () => {
  const base = () => decodeConfig(fromHex(GOLDEN));
  it('round-trips shortcuts, media keys, open-app and type-text with text', () => {
    const c = base();
    c.keys[0].press = { type: ActionType.KeyCombo, param: comboParam(MOD.ctrl | MOD.shift, 0x10) };
    c.keys[1].press = { type: ActionType.Media, param: 5 };
    c.keys[2].press = { type: ActionType.OpenApp, param: 0 };
    c.keys[3].hold = { type: ActionType.TypeText, param: 3 };
    c.texts = ['Spotify', '', '', 'hello world!', 'x', '', '', 'last slot'];
    expect(decodeConfig(encodeConfig(c))).toEqual(c);
  });
  it('rejects invalid keyboard actions', () => {
    const bad: Array<[string, (c: ReturnType<typeof base>) => void]> = [
      ['key code too low', (c) => { c.keys[0].press = { type: ActionType.KeyCombo, param: 0x0001 }; }],
      ['modifier out of range', (c) => { c.keys[0].press = { type: ActionType.KeyCombo, param: (0x10 << 8) | 0x06 }; }],
      ['media 0', (c) => { c.keys[0].press = { type: ActionType.Media, param: 0 }; }],
      ['media 8', (c) => { c.keys[0].press = { type: ActionType.Media, param: 8 }; }],
      ['text slot 8', (c) => { c.keys[0].press = { type: ActionType.OpenApp, param: 8 }; }],
      ['text too long', (c) => { c.texts[0] = 'x'.repeat(25); }],
      ['non-ASCII text', (c) => { c.texts[0] = 'caf\u00e9'; }],
      ['control char', (c) => { c.texts[1] = 'a\nb'; }],
    ];
    for (const [name, f] of bad) { const c = base(); f(c); expect(validateConfig(c), name).not.toBeNull(); }
    expect(validateConfig(base())).toBeNull();
  });
  it('default shortcut is valid', () => {
    const c = base(); c.keys[0].press = { type: ActionType.KeyCombo, param: DEFAULT_COMBO };
    expect(validateConfig(c)).toBeNull();
  });
});

// Format-2 config (4 text slots, 234 bytes) exactly as printed by the real board running firmware 0.3.0.
const GOLDEN_V2 = '0202200370171b101e1e000000000000000000000000000000000000000000000000000100000000000100000300000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000005b5a';
describe('format 2 (older firmware) is still readable', () => {
  it('decodes, pads to 8 text slots and re-encodes as format 6', () => {
    const b = fromHex(GOLDEN_V2);
    expect(b.length).toBe(CONFIG_BYTES_V2);
    const c = decodeConfig(b);
    expect(c.texts).toEqual(Array(8).fill(''));
    const v3 = encodeConfig(c);
    expect(v3.length).toBe(CONFIG_BYTES); expect(v3[0]).toBe(6);
    expect(decodeConfig(v3)).toEqual(c);
  });
});

// Format-3 config exactly as printed by the real board running firmware 0.3.1 (includes the owner's saved text "notepad").
const GOLDEN_V3 = '0306200370171b101e1e000d05000000000f00000000000d07000000000e00000000000100000000000100000300000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a0000076e6f74657061640000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000726';
describe('format 3 (firmware 0.3.1) is still readable', () => {
  it('decodes with the default display settings and migrates to format 6', () => {
    const b = fromHex(GOLDEN_V3);
    expect(b.length).toBe(CONFIG_BYTES_V3);
    const c = decodeConfig(b);
    expect(c.texts.filter((t) => t !== '')).toContain('notepad');
    expect(c.contrast).toBe(207); expect(c.rotate180).toBe(0);
    const v4 = encodeConfig(c);
    expect(v4.length).toBe(CONFIG_BYTES); expect(v4[0]).toBe(6);
    expect(decodeConfig(v4)).toEqual(c);
  });
});
describe('format 4: display settings and show-message', () => {
  it('round trips contrast, rotation and a show-message action; rejects bad values', () => {
    const c = decodeConfig(fromHex(GOLDEN_V3));
    c.contrast = 40; c.rotate180 = 1; c.keys[0].press = { type: ActionType.ShowMessage, param: (5 << 8) | 2 };
    expect(decodeConfig(encodeConfig(c))).toEqual(c);
    for (const bad of [{ type: ActionType.ShowMessage, param: 2 }, { type: ActionType.ShowMessage, param: (31 << 8) | 2 }, { type: ActionType.ShowMessage, param: (5 << 8) | 8 }]) {
      const d = structuredClone(c); d.keys[0].press = bad; expect(validateConfig(d)).not.toBeNull();
    }
    const r = structuredClone(c); r.rotate180 = 2; expect(validateConfig(r)).toMatch(/rotate/);
    const k = structuredClone(c); k.contrast = 300; expect(validateConfig(k)).toMatch(/contrast/);
  });
});

describe('format 5: knob override', () => {
  it('a format-4 file (336 bytes, as flashed in firmware 0.4-0.5.0) still decodes with the knob following the target', () => {
    const c = decodeConfig(fromHex(GOLDEN_V3));
    const v5 = encodeConfig(c);
    const v4 = new Uint8Array(CONFIG_BYTES_V4); v4.set(v5.subarray(0, CONFIG_BYTES_V4 - 2)); v4[0] = 4;
    const crc = crc16(v4.subarray(0, CONFIG_BYTES_V4 - 2)); v4[CONFIG_BYTES_V4 - 2] = crc & 255; v4[CONFIG_BYTES_V4 - 1] = crc >> 8;
    const d = decodeConfig(v4);
    expect(d.knobMode).toBe(0); expect(d.knobCw.type).toBe(ActionType.None); expect(d).toEqual(c);
  });
  it('round trips a fixed-action knob and the locked modes; rejects bad values', () => {
    const c = decodeConfig(fromHex(GOLDEN_V3));
    c.knobMode = 4; c.knobCw = { type: ActionType.Media, param: 5 }; c.knobCcw = { type: ActionType.Media, param: 6 }; c.knobPush = { type: ActionType.Media, param: 7 };
    expect(decodeConfig(encodeConfig(c))).toEqual(c);
    for (const m of [1, 2, 3]) { const d = structuredClone(c); d.knobMode = m; expect(decodeConfig(encodeConfig(d)).knobMode).toBe(m); }
    const bad = structuredClone(c); bad.knobMode = 5; expect(validateConfig(bad)).toMatch(/knob mode/);
    const bad2 = structuredClone(c); bad2.knobCw = { type: ActionType.Media, param: 9 }; expect(validateConfig(bad2)).toMatch(/knob action/);
  });
  it('the JSON export keeps the knob override and old files without it import as "follows the last key"', async () => {
    const { exportConfigJson, importConfigJson } = await import('../config/json');
    const c = decodeConfig(fromHex(GOLDEN_V3)); c.knobMode = 4; c.knobCw = { type: ActionType.Media, param: 5 };
    expect(importConfigJson(exportConfigJson(c))).toEqual(c);
    const o = JSON.parse(exportConfigJson(decodeConfig(fromHex(GOLDEN_V3)))); delete o.config.knobMode; delete o.config.knobCw; delete o.config.knobCcw; delete o.config.knobPush;
    expect(importConfigJson(JSON.stringify(o)).knobMode).toBe(0);
  });
});

describe('format 6: widgets', () => {
  const base = () => decodeConfig(fromHex(GOLDEN_V3));
  it('a format-5 file (346 bytes) still decodes with the default widgets and no prayer times', () => {
    const v6 = encodeConfig(base());
    const v5 = new Uint8Array(CONFIG_BYTES_V5); v5.set(v6.subarray(0, CONFIG_BYTES_V5 - 2)); v5[0] = 5;
    const crc = crc16(v5.subarray(0, CONFIG_BYTES_V5 - 2)); v5[CONFIG_BYTES_V5 - 2] = crc & 255; v5[CONFIG_BYTES_V5 - 1] = crc >> 8;
    const d = decodeConfig(v5);
    expect(d.widgets).toEqual([1, 4, 5]); expect(d.clock24).toBe(1); expect(d.clockSeconds).toBe(0); expect(d.prayers).toEqual(Array(5).fill(0xffff)); expect(d).toEqual(base());
  });
  it('round trips widget slots, clock options, prayer times and the widget actions', () => {
    const c = base();
    c.widgets = [3, 2, 0]; c.clock24 = 0; c.clockSeconds = 1; c.prayers = [312, 750, 940, 1110, 1439];
    c.keys[0].press = { type: ActionType.ShowWidget, param: (10 << 8) | 3 }; c.keys[1].press = { type: ActionType.CycleWidgets, param: 15 };
    c.keys[2].press = { type: ActionType.Countdown, param: 25 }; c.keys[2].hold = { type: ActionType.Countdown, param: 0 };
    const e = encodeConfig(c); expect(e.length).toBe(361); expect(e[0]).toBe(6);
    expect(decodeConfig(e)).toEqual(c);
  });
  it('keeps Play animation at 17 and the widget actions after it (saved configs depend on these numbers)', () => {
    expect([ActionType.ShowMessage, ActionType.PlayAnimation, ActionType.ShowWidget, ActionType.CycleWidgets, ActionType.Countdown, ActionType.FanToggle]).toEqual([16, 17, 18, 19, 20, 21]);
  });
  it('rejects bad widget ids, clock options, prayer times and action parameters', () => {
    const bad = (f: (c: ReturnType<typeof base>) => void, re: RegExp) => { const c = base(); f(c); expect(validateConfig(c)).toMatch(re); };
    bad((c) => { c.widgets[0] = 6; }, /widget slots/); bad((c) => { c.widgets = [1, 2]; }, /widget slots/);
    bad((c) => { c.clock24 = 2; }, /clock options/); bad((c) => { c.prayers[1] = 1440; }, /prayer times/); bad((c) => { c.prayers[0] = -1; }, /prayer times/);
    for (const a of [{ type: ActionType.ShowWidget, param: 0 }, { type: ActionType.ShowWidget, param: (61 << 8) | 1 }, { type: ActionType.ShowWidget, param: 6 }, { type: ActionType.CycleWidgets, param: 61 }, { type: ActionType.Countdown, param: 181 }, { type: ActionType.Countdown, param: -1 }]) {
      const c = base(); c.keys[0].press = a; expect(validateConfig(c)).not.toBeNull();
    }
  });
  it('JSON export keeps widget settings and old files import with the defaults', async () => {
    const { exportConfigJson, importConfigJson } = await import('../config/json');
    const c = base(); c.widgets = [2, 3, 4]; c.prayers = [300, 0xffff, 900, 1100, 1200]; c.clock24 = 0;
    expect(importConfigJson(exportConfigJson(c))).toEqual(c);
    const o = JSON.parse(exportConfigJson(base())); delete o.config.widgets; delete o.config.prayers; delete o.config.clock24; delete o.config.clockSeconds;
    const d = importConfigJson(JSON.stringify(o)); expect(d.widgets).toEqual([1, 4, 5]); expect(d.prayers).toEqual(Array(5).fill(0xffff));
  });
});
