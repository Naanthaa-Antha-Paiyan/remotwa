import { describe, expect, it } from 'vitest';
import { CLASSIC_BANNER_SCENE, CLASSIC_SCENE, DEFAULT_SCENE } from './default';
import { ICON_ART, iconBytes } from './icons';
import { decodeProgram, parseTemplate, ProgramError, renderProgram, validateAndCompile, type Scene } from './scene';
import { ICON_NAMES, LIMITS } from './ops';
import { crc16 } from '../protocol/codec';

const base = (): Scene => ({ v: 1, pages: [{ id: 'p', when: '1', widgets: [{ t: 'text', x: 0, y: 9, font: '6x10', text: 'hi' }] }] });
const problems = (s: unknown) => validateAndCompile(s).problems.map((p) => `${p.path}: ${p.message}`);
const V = (o: Record<string, string | number> = {}) => withBanner({ 'fan.on': 0, 'fan.speed': 2, 'ac.on': 0, 'ac.temp': 27, 'light.on': 0, target: 0, 'battery.pct': 50, 'battery.mv': 3840, 'battery.v': '3.84', last: '', since_action_ms: 999999, uptime_s: 5, ...o });
function withBanner(v: Record<string, string | number>) { return { banner: v.last && (v.since_action_ms as number) < 1500 ? 1 : 0, ...v }; }

describe('default scene', () => {
  const r = validateAndCompile(DEFAULT_SCENE);
  it('compiles within the budget', () => { expect(r.problems).toEqual([]); expect(r.budget.bytes).toBeLessThan(700); expect(r.budget).toMatchObject({ pages: 3, widgets: 31 }); });
  it('home page shows the Bento layout with bold crossed-out BT icon when disconnected', () => {
    const p = decodeProgram(r.bytes!);
    const home = renderProgram(p, V({ 'fan.on': 1, 'fan.speed': 4, 'ac.on': 1, 'ac.temp': 25, 'light.on': 1, ble: 0, 'battery.pct': 91, last: '' }));
    expect(home.page).toBe(2);
    const texts = home.ops.filter((o) => o.op === 'text').map((o) => (o as { text: string }).text);
    expect(texts).toEqual(['F', '4', 'AC', '25C', 'LT', 'on', '91%', 'Ready']);
    expect(home.ops.some((o) => o.op === 'bitmap')).toBe(true);
    expect(home.ops.some((o) => o.op === 'icon')).toBe(false);
  });
  it('classic scene still shows the legacy text list and USB message', () => {
    const cr = validateAndCompile(CLASSIC_BANNER_SCENE);
    const p = decodeProgram(cr.bytes!);
    const home = renderProgram(p, V({ 'fan.on': 1, 'fan.speed': 4, 'ac.on': 1, 'ac.temp': 25, target: 1, last: '' }));
    expect(home.page).toBe(2);
    const texts = home.ops.filter((o) => o.op === 'text').map((o) => (o as { text: string }).text);
    expect(texts).toEqual(['ready', '>Fan   on  spd 4', ' AC    on  25C', ' Light off', '3.84V 50%']);
    expect(home.ops.find((o) => o.op === 'bar')).toMatchObject({ x: 92, y: 54, w: 32, h: 9, pct: 50, nub: true });
    const o = renderProgram(p, V({ 'battery.mv': 0, 'battery.v': '0.00' }));
    expect(o.ops.some((x) => x.op === 'bar')).toBe(false);
    expect(o.ops.some((x) => x.op === 'text' && (x as { text: string }).text === 'USB / no battery')).toBe(true);
    expect(validateAndCompile(CLASSIC_SCENE).problems).toEqual([]);
  });
  it('banner appears for 1.5 s after an action and switches to the small font for long labels', () => {
    const p = decodeProgram(r.bytes!);
    const a = renderProgram(p, V({ last: 'fan ON', since_action_ms: 100 }));
    expect(a.page).toBe(0); expect(a.ops[1]).toMatchObject({ op: 'text', font: '10x20', align: 'center', invert: true, text: 'fan ON' });
    const b = renderProgram(p, V({ last: 'AC swing ON now', since_action_ms: 100 }));
    expect(b.page).toBe(1); expect(b.ops[1]).toMatchObject({ font: '7x13b' });
    expect(renderProgram(p, V({ last: 'fan ON', since_action_ms: 1500 })).page).toBe(2);
    expect(renderProgram(p, V({ last: '', since_action_ms: 0 })).page).toBe(2);
  });
});

describe('scene validation', () => {
  it('accepts a minimal scene and reports the budget', () => { const r = validateAndCompile(base()); expect(r.problems).toEqual([]); expect(r.budget).toMatchObject({ pages: 1, widgets: 1 }); });
  it('rejects non-scenes with plain messages', () => {
    expect(problems(null)).toEqual([': the scene must be a JSON object']);
    expect(problems({ v: 2, pages: [] })[0]).toMatch(/only scene format 1/);
    expect(problems({ v: 1, pages: [] })).toContain('pages: there must be at least one page');
  });
  it('checks pages: count, ids, when expression', () => {
    const s = base(); s.pages = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, when: '1', widgets: [] }));
    expect(problems(s).join('|')).toMatch(/too many pages \(9, max 8\)/);
    const d = base(); d.pages.push({ id: 'p', when: '1', widgets: [] }); expect(problems(d).join('|')).toMatch(/used twice/);
    const w = base(); w.pages[0].when = 'fan.spd > 1'; expect(problems(w).join('|')).toMatch(/pages\[0\]\.when: unknown name "fan.spd" \(did you mean "fan.speed"\?\)/);
  });
  it('checks widget fields', () => {
    const s = base(); (s.pages[0].widgets[0] as { x: number }).x = 300; expect(problems(s)).toEqual(['pages[0].widgets[0].x: must be 0 to 255']);
    const f = base(); (f.pages[0].widgets[0] as { font: string }).font = 'comic'; expect(problems(f).join('|')).toMatch(/unknown font "comic"/);
    const i = base(); i.pages[0].widgets = [{ t: 'icon', x: 0, y: 0, name: 'cat' as never }]; expect(problems(i).join('|')).toMatch(/unknown icon "cat"/);
    const u = base(); u.pages[0].widgets = [{ t: 'zzz' } as never]; expect(problems(u).join('|')).toMatch(/unknown widget type "zzz"/);
  });
  it('limits widgets per page and text length', () => {
    const s = base(); s.pages[0].widgets = Array.from({ length: 33 }, () => ({ t: 'line' as const, x1: 0, y1: 0, x2: 5, y2: 5 }));
    expect(problems(s).join('|')).toMatch(/too many widgets on this page \(33, max 32\)/);
    const t = base(); (t.pages[0].widgets[0] as { text: string }).text = 'x'.repeat(65); expect(problems(t).join('|')).toMatch(/1 characters too long \(max 64\)/);
  });
  it('supports optional corner radius on rect widgets', () => {
    const s: Scene = { v: 1, pages: [{ id: 'r', when: '1', widgets: [{ t: 'rect', x: 1, y: 2, w: 20, h: 12, r: 3 }, { t: 'rect', x: 25, y: 2, w: 20, h: 12, r: 4, fill: true }] }] };
    const r = validateAndCompile(s); expect(r.problems).toEqual([]);
    const ops = renderProgram(decodeProgram(r.bytes!), V()).ops;
    expect(ops).toEqual([{ op: 'rect', x: 1, y: 2, w: 20, h: 12, r: 3, fill: false, invert: false }, { op: 'rect', x: 25, y: 2, w: 20, h: 12, r: 4, fill: true, invert: false }]);
  });
  it('rejects a scene that is over 2 KB and says by how much', () => {
    const s = base(); s.pages = Array.from({ length: 8 }, (_, p) => ({ id: `p${p}`, when: '1', widgets: Array.from({ length: 24 }, (_, w) => ({ t: 'text' as const, x: 0, y: 9, font: '6x10' as const, text: `{fan.speed + ${w}}{last}{ac.temp}` })) }));
    const r = validateAndCompile(s); expect(r.bytes).toBeUndefined(); expect(r.problems.map((x) => x.message).join('|')).toMatch(/bytes too big/); expect(r.budget.bytes).toBeGreaterThan(LIMITS.bytes);
  });
  it('validates bitmaps', () => {
    const ok = base(); ok.pages[0].widgets = [{ t: 'bitmap', x: 0, y: 0, w: 8, h: 2, data: btoa('\x0f\xf0') }];
    expect(validateAndCompile(ok).problems).toEqual([]);
    const bad = base(); bad.pages[0].widgets = [{ t: 'bitmap', x: 0, y: 0, w: 8, h: 2, data: btoa('\x0f') }]; expect(problems(bad).join('|')).toMatch(/is 1 bytes but 8x2 needs 2/);
    const big = base(); big.pages[0].widgets = [{ t: 'bitmap', x: 0, y: 0, w: 200, h: 2, data: '' }]; expect(problems(big).join('|')).toMatch(/must be 1 to 128/);
  });
});

describe('text templates', () => {
  it('splits literals and expressions, with brace escapes', () => {
    expect(parseTemplate('a {x} b')).toEqual([{ lit: 'a ' }, { expr: 'x' }, { lit: ' b' }]);
    expect(parseTemplate('{{x}}')).toEqual([{ lit: '{x}' }]);
    expect(parseTemplate("{a ? '}' : 'b'}")).toEqual([{ expr: "a ? '}' : 'b'" }]);
    expect(() => parseTemplate('{x')).toThrow(/never closed/); expect(() => parseTemplate('x}')).toThrow(/no matching/);
  });
});

describe('binary round trip', () => {
  it('decode(compile(scene)) renders the same as the scene says, for every widget type', () => {
    const s: Scene = { v: 1, pages: [{ id: 'a', when: 'ac.on', widgets: [{ t: 'text', x: 1, y: 2, font: '9x15', align: 'right', text: 'T{ac.temp}' }] }, { id: 'b', when: '1', widgets: [
      { t: 'bar', x: 1, y: 2, w: 30, h: 8, value: 'battery.pct', invert: true }, { t: 'rect', x: 3, y: 4, w: 5, h: 6 }, { t: 'line', x1: 1, y1: 2, x2: 3, y2: 4 },
      { t: 'icon', x: 5, y: 6, name: 'bolt', show: 'ble' }, { t: 'icon', x: 5, y: 6, name: 'fan', show: '!ble' }, { t: 'bitmap', x: 0, y: 0, w: 8, h: 1, data: btoa('\xaa') } ] }] };
    const r = validateAndCompile(s); expect(r.problems).toEqual([]);
    const p = decodeProgram(r.bytes!);
    expect(renderProgram(p, V({ 'ac.on': 1, 'ac.temp': 21 })).ops).toEqual([{ op: 'text', x: 1, y: 2, font: '9x15', align: 'right', invert: false, text: 'T21' }]);
    const b = renderProgram(p, V({ ble: 1 }));
    expect(b.page).toBe(1);
    expect(b.ops.map((o) => o.op)).toEqual(['bar', 'rect', 'line', 'icon', 'bitmap']);
    expect(b.ops[0]).toMatchObject({ invert: true, pct: 50 }); expect(b.ops[3]).toMatchObject({ name: 'bolt' }); expect(b.ops[4]).toMatchObject({ data: [0xaa] });
    expect(renderProgram(p, V({ ble: 0 })).ops[3]).toMatchObject({ name: 'fan' });
  });
  it('no page matching shows nothing', () => {
    const s = base(); s.pages[0].when = '0'; expect(renderProgram(decodeProgram(validateAndCompile(s).bytes!), V())).toEqual({ page: -1, ops: [] });
  });
  it('the decoder rejects damaged programs like the firmware does', () => {
    const good = validateAndCompile(DEFAULT_SCENE).bytes!;
    const flip = good.slice(); flip[10] ^= 1; expect(() => decodeProgram(flip)).toThrow(/CRC/);
    expect(() => decodeProgram(good.slice(0, good.length - 1))).toThrow(ProgramError);
    const fix = (b: Uint8Array) => { const c = crc16(b.subarray(0, b.length - 2)); b[b.length - 2] = c & 255; b[b.length - 1] = c >> 8; return b; };
    const magic = good.slice(); magic[0] = 0; expect(() => decodeProgram(fix(magic))).toThrow(/not a display program/);
    const pages = good.slice(); pages[2] = 0; expect(() => decodeProgram(fix(pages))).toThrow(/too many pages/);
    const type = good.slice(); const at = type.findIndex((_, i) => i > 8 && type[i] === 3 && type[i - 1] === 1); type[at] = 99; try { decodeProgram(fix(type)); } catch (e) { expect(e).toBeInstanceOf(ProgramError); }
    expect(() => decodeProgram(new Uint8Array(3000))).toThrow(/wrong length/);
  });
  it('trailing garbage is rejected', () => {
    const good = validateAndCompile(base()).bytes!; const longer = new Uint8Array(good.length + 1); longer.set(good.subarray(0, good.length - 2)); longer[longer.length - 3] = 0;
    const c = crc16(longer.subarray(0, longer.length - 2)); longer[longer.length - 2] = c & 255; longer[longer.length - 1] = c >> 8;
    expect(() => decodeProgram(longer)).toThrow(/extra bytes/);
  });
});

describe('icons', () => {
  it('are 16x16 ASCII art with some lit pixels', () => {
    for (const n of ICON_NAMES) { expect(ICON_ART[n]).toHaveLength(16); for (const row of ICON_ART[n]) expect(row).toMatch(/^[.#]{16}$/); expect(iconBytes(n).length).toBe(32); expect(iconBytes(n).some((b) => b)).toBe(true); }
  });
});

import { SELF_TEST_SCENE, SELF_TEST_VARS } from './selfTest';
describe('self-test scene (shared with the firmware)', () => {
  it('evaluates to the expected strings', () => {
    const r = validateAndCompile(SELF_TEST_SCENE); expect(r.problems).toEqual([]);
    const texts = renderProgram(decodeProgram(r.bytes!), SELF_TEST_VARS).ops.map((o) => (o as { text: string }).text);
    expect(texts).toEqual(['7', '-3|0|-3', '394100', '  7|5|1', 'onnone', '2401', '-262140', 'x'.repeat(40) + 'y'.repeat(7), 'fan ON/3.98/AC/700/125', '101', '12abc1', 'abcd|-3|9']);
  });
});
