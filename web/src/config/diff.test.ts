import { describe, expect, it } from 'vitest';
import { decodeConfig, fromHex, type Config } from '../protocol/codec';
import { ActionType } from '../protocol/ids';
import { diffConfigs } from './diff';
import { exportConfigJson, importConfigJson } from './json';

const GOLDEN = '0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914';
const base = (): Config => decodeConfig(fromHex(GOLDEN));

describe('diffConfigs', () => {
  it('is empty for identical configs', () => { expect(diffConfigs(base(), base())).toEqual([]); });
  it('reports changed keys, settings, macros and knob', () => {
    const b = base();
    b.keys[0].press = { type: ActionType.FanSpeed, param: 3 };
    b.keys[7].hold = { type: ActionType.None, param: 0 };
    b.holdMs = 1000; b.knob[1].step = 2;
    b.macros[0].steps[1] = { type: ActionType.AcOn, param: 0 };
    const d = diffConfigs(base(), b);
    expect(d).toContain('Top 1 press: none -> Fan: Set speed - speed 3');
    expect(d.some((l) => l.startsWith('Bottom 4 hold'))).toBe(true);
    expect(d).toContain('Hold time: 800 ms -> 1000 ms');
    expect(d).toContain('Knob (AC) step: 1 -> 2');
    expect(d.some((l) => l.startsWith('Macro 0'))).toBe(true);
    expect(d.length).toBe(5);
  });
  it('ignores macro steps beyond n', () => {
    const b = base(); b.macros[0].steps[3] = { type: ActionType.FanBoost, param: 0 };
    expect(diffConfigs(base(), b)).toEqual([]);
  });
});

describe('JSON import/export', () => {
  it('round-trips', () => { const c = base(); expect(importConfigJson(exportConfigJson(c))).toEqual(c); });
  it('rejects garbage and wrong files', () => {
    expect(() => importConfigJson('nope')).toThrow(/JSON/);
    expect(() => importConfigJson('{"format":"other"}')).toThrow(/remotwa/);
    expect(() => importConfigJson('{"format":"remotwa-config","formatVersion":9,"config":{}}')).toThrow(/version/);
  });
  it('rejects invalid values and wrong shapes', () => {
    const bad = (mut: (o: any) => void) => { const o = JSON.parse(exportConfigJson(base())); mut(o); return JSON.stringify(o); };
    expect(() => importConfigJson(bad((o) => { o.config.keys[0].press = { type: 2, param: 9 }; }))).toThrow(/not allowed/);
    expect(() => importConfigJson(bad((o) => { o.config.holdMs = 5; }))).toThrow(/hold/);
    expect(() => importConfigJson(bad((o) => { o.config.keys.pop(); }))).toThrow(/keys/);
    expect(() => importConfigJson(bad((o) => { o.config.holdMs = 'x'; }))).toThrow(/whole number/);
    expect(() => importConfigJson(bad((o) => { delete o.config.knob; }))).toThrow(/knob/);
    expect(() => importConfigJson(bad((o) => { o.config.macros[0].steps.pop(); }))).toThrow(/macros/);
  });
});
