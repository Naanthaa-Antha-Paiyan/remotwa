import { describe, expect, it } from 'vitest';
import { compileExpr, evalExpr, ExprError, makePool, runBytecode, stackDepth } from './expr';
import { Op } from './ops';

const V = { 'fan.on': 1, 'fan.speed': 3, 'ac.on': 0, 'ac.temp': 27, 'light.on': 0, target: 2, 'battery.pct': 82, 'battery.mv': 3980, 'battery.v': '3.98', last: 'fan ON', since_action_ms: 700, uptime_s: 125, ble: 1, pc: 0 } as const;
const ev = (s: string) => evalExpr(s, V);

describe('expression evaluator', () => {
  it('numbers, precedence and parentheses', () => {
    expect(ev('1 + 2 * 3')).toBe(7); expect(ev('(1 + 2) * 3')).toBe(9); expect(ev('10 - 4 - 3')).toBe(3);
    expect(ev('-5 + 2')).toBe(-3); expect(ev('7 / 2')).toBe(3); expect(ev('-7 / 2')).toBe(-3); expect(ev('5 / 0')).toBe(0);
  });
  it('comparisons and logic', () => {
    expect(ev('fan.speed >= 3')).toBe(1); expect(ev('fan.speed < 3')).toBe(0); expect(ev('target == 2 && fan.on')).toBe(1);
    expect(ev('ac.on || light.on')).toBe(0); expect(ev('!ac.on')).toBe(1); expect(ev('1 != 1')).toBe(0);
  });
  it('strings, concatenation and mixed types', () => {
    expect(ev("'a' + 'b'")).toBe('ab'); expect(ev("'speed ' + fan.speed")).toBe('speed 3'); expect(ev("fan.speed + ' rpm'")).toBe('3 rpm');
    expect(ev("last == 'fan ON'")).toBe(1); expect(ev("last != ''")).toBe(1); expect(ev("battery.v + 'V'")).toBe('3.98V'); expect(ev('"double"')).toBe('double');
  });
  it('ternary keeps the type of the chosen branch and nests', () => {
    expect(ev("fan.on ? 'on' : 'off'")).toBe('on'); expect(ev("ac.on ? 1 : 2")).toBe(2);
    expect(ev("ac.on ? 'a' : light.on ? 'b' : 'c'")).toBe('c');
  });
  it('functions', () => {
    expect(ev('min(3, 9)')).toBe(3); expect(ev('max(3, 9)')).toBe(9); expect(ev('abs(-4)')).toBe(4); expect(ev('clamp(150, 0, 100)')).toBe(100);
    expect(ev("pad(7, 3)")).toBe('  7'); expect(ev("pad('abcd', 2)")).toBe('abcd'); expect(ev("len('hello')")).toBe(5); expect(ev('len(fan.speed)')).toBe(1);
  });
  it('wraps like int32 and limits string length to 47', () => {
    expect(ev('32767 * 32767 * 4')).toBe(Math.imul(Math.imul(32767, 32767), 4));
    expect(String(ev("'" + 'x'.repeat(40) + "' + '" + 'y'.repeat(40) + "'")).length).toBe(47);
  });
  it('strings used as numbers read a leading integer, else 0', () => {
    expect(ev("'12abc' + 1")).toBe('12abc1');          // + with a string concatenates
    expect(ev("'12abc' * 2")).toBe(24); expect(ev("'abc' * 2")).toBe(0); expect(ev("'x' < 1")).toBe(1);
  });
  it('unknown variables are readable as 0 or empty rather than failing', () => {
    expect(runBytecode([Op.Var, 99], [], {})).toBe(0);
  });
});

describe('expression compiler errors (plain language)', () => {
  const err = (s: string) => { try { compileExpr(s, makePool()); } catch (e) { return (e as ExprError).message; } return ''; };
  it('names the problem', () => {
    expect(err('fan.spd')).toMatch(/unknown name "fan.spd" \(did you mean "fan.speed"\?\)/);
    expect(err('1 +')).toMatch(/ended too early/); expect(err('(1 + 2')).toMatch(/expected "\)"/); expect(err("'abc")).toMatch(/not closed/);
    expect(err('1 $ 2')).toMatch(/unexpected character "\$"/); expect(err('min(1)')).toMatch(/min\(\) needs 2 values, got 1/);
    expect(err('40000')).toMatch(/above 32767/); expect(err('1 2')).toMatch(/unexpected "2"/);
  });
  it('enforces the token and stack limits', () => {
    expect(err(Array(17).fill('1').join(' + '))).toMatch(/too long/);                    // 33 parts
    expect(err(Array(16).fill('1').join(' + '))).toBe('');                                // 31 parts fits
    expect(err('1?1:1?1:1?1:1?1:1?1:1')).toMatch(/too deeply nested/);
  });
  it('stackDepth rejects broken programs', () => {
    expect(() => stackDepth([Op.Add])).toThrow(); expect(() => stackDepth([Op.PushI16, 1, 0, Op.PushI16, 1, 0])).toThrow(); expect(() => stackDepth([0xee])).toThrow();
    expect(stackDepth([Op.PushI16, 1, 0, Op.PushI16, 2, 0, Op.Add])).toBe(2);
  });
});
