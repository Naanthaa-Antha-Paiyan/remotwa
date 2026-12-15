import { actionValid, validateConfig, type Action, type Config } from '../protocol/codec';
import { DEFAULT_CONTRAST, FORMAT_VERSION, MACRO_STEPS, NUM_KEYS, NUM_MACROS, NUM_TEXTS } from '../protocol/ids';
import { textsWithoutSecrets } from '../devices/textSlots';

const FORMAT = 'remotwa-config';

export function exportConfigJson(c: Config): string {
  // Passwords ("Type password" actions) are left out of exported files: the file may be shared or kept in a cloud folder. Re-enter them after importing.
  return JSON.stringify({ format: FORMAT, formatVersion: FORMAT_VERSION, config: { ...c, texts: textsWithoutSecrets(c) } }, null, 2);
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function action(v: unknown, where: string): Action {
  if (!isObj(v) || !isInt(v.type) || !isInt(v.param)) throw new Error(`${where}: not a valid action`);
  const a = { type: v.type, param: v.param };
  if (!actionValid(a)) throw new Error(`${where}: action not allowed (${a.type}, ${a.param})`);
  return a;
}

function padTexts(v: unknown): string[] {
  if (v === undefined) return Array(NUM_TEXTS).fill('');
  if (!Array.isArray(v) || v.length > NUM_TEXTS || !v.every((t: unknown) => typeof t === 'string')) throw new Error(`texts: expected up to ${NUM_TEXTS} strings`);
  return [...(v as string[]), ...Array(NUM_TEXTS - v.length).fill('')];
}

/** Parses and fully validates an exported file. Throws an Error with a readable message; never returns a bad config. */
export function importConfigJson(text: string): Config {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('not a JSON file'); }
  if (!isObj(raw) || raw.format !== FORMAT) throw new Error('not a remotwa config file');
  if (!isInt(raw.formatVersion) || raw.formatVersion < 1 || raw.formatVersion > FORMAT_VERSION) throw new Error(`unsupported format version ${String(raw.formatVersion)}`);
  const c = raw.config;
  if (!isObj(c)) throw new Error('missing config');
  const num = (k: string) => { const v = c[k]; if (!isInt(v)) throw new Error(`${k}: must be a whole number`); return v; };
  if (!Array.isArray(c.keys) || c.keys.length !== NUM_KEYS) throw new Error(`keys: expected ${NUM_KEYS} entries`);
  if (!Array.isArray(c.macros) || c.macros.length !== NUM_MACROS) throw new Error(`macros: expected ${NUM_MACROS} entries`);
  if (!Array.isArray(c.knob) || c.knob.length !== 3) throw new Error('knob: expected 3 entries');
  const cfg: Config = {
    version: num('version'), holdMs: num('holdMs'), swingMs: num('swingMs'), acDefaultTemp: num('acDefaultTemp'),
    acMinTemp: num('acMinTemp'), acMaxTemp: num('acMaxTemp'), sleepSec: num('sleepSec'),
    keys: c.keys.map((k: unknown, i: number) => {
      if (!isObj(k)) throw new Error(`keys[${i}]: invalid`);
      return { press: action(k.press, `keys[${i}].press`), hold: action(k.hold, `keys[${i}].hold`) };
    }),
    macros: c.macros.map((m: unknown, i: number) => {
      if (!isObj(m) || !isInt(m.n) || !Array.isArray(m.steps) || m.steps.length !== MACRO_STEPS) throw new Error(`macros[${i}]: invalid`);
      return { n: m.n, steps: m.steps.map((s: unknown, j: number) => action(s, `macros[${i}].steps[${j}]`)) };
    }),
    texts: padTexts(c.texts),
    contrast: c.contrast === undefined ? DEFAULT_CONTRAST : num('contrast'), rotate180: c.rotate180 === undefined ? 0 : num('rotate180'),
    widgets: c.widgets === undefined ? [1, 4, 5] : (Array.isArray(c.widgets) && c.widgets.length === 3 && c.widgets.every(isInt) ? c.widgets : (() => { throw new Error('widgets: expected 3 whole numbers'); })()),
    clock24: c.clock24 === undefined ? 1 : num('clock24'), clockSeconds: c.clockSeconds === undefined ? 0 : num('clockSeconds'),
    prayers: c.prayers === undefined ? [0xffff, 0xffff, 0xffff, 0xffff, 0xffff] : (Array.isArray(c.prayers) && c.prayers.length === 5 && c.prayers.every(isInt) ? c.prayers : (() => { throw new Error('prayers: expected 5 whole numbers'); })()),
    knobMode: c.knobMode === undefined ? 0 : num('knobMode'),
    knobCw: c.knobCw === undefined ? { type: 0, param: 0 } : action(c.knobCw, 'knobCw'),
    knobCcw: c.knobCcw === undefined ? { type: 0, param: 0 } : action(c.knobCcw, 'knobCcw'),
    knobPush: c.knobPush === undefined ? { type: 0, param: 0 } : action(c.knobPush, 'knobPush'),
    knob: c.knob.map((k: unknown, i: number) => {
      if (!isObj(k) || !isInt(k.turn) || !isInt(k.step)) throw new Error(`knob[${i}]: invalid`);
      return { turn: k.turn, step: k.step, push: action(k.push, `knob[${i}].push`) };
    }),
  };
  const err = validateConfig(cfg);
  if (err) throw new Error(err);
  return cfg;
}
