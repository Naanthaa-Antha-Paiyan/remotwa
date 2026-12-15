import { describe, expect, it } from 'vitest';
import { decodeConfig, fromHex, type Config } from '../protocol/codec';
import { ActionType } from '../protocol/ids';
import { freeTextSlot, textSlotUses } from './textSlots';

const H = '0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914';
const base = (): Config => decodeConfig(fromHex(H));

describe('text slots', () => {
  it('picks the first unused slot', () => {
    const c = base();
    expect(freeTextSlot(c)).toBe(0);
    c.keys[1].press = { type: ActionType.TypeText, param: 0 };
    expect(freeTextSlot(c)).toBe(1);
    c.keys[3].press = { type: ActionType.OpenApp, param: 1 };
    c.keys[0].hold = { type: ActionType.TypeText, param: 2 };
    expect(freeTextSlot(c)).toBe(3);
    c.keys[2].press = { type: ActionType.TypeText, param: 3 };
    expect(freeTextSlot(c)).toBe(4);
  });
  it('returns -1 when all eight slots are used', () => {
    const c = base();
    for (let i = 0; i < 8; i++) c.keys[i].press = { type: ActionType.TypeText, param: i };
    expect(freeTextSlot(c)).toBe(-1);
  });
  it('reports every use including macros and knob push, and detects sharing', () => {
    const c = base();
    c.keys[1].press = { type: ActionType.TypeText, param: 0 };
    c.keys[3].press = { type: ActionType.OpenApp, param: 0 };
    c.macros[2].n = 1; c.macros[2].steps[0] = { type: ActionType.OpenApp, param: 0 };
    c.knob[0].push = { type: ActionType.TypeText, param: 3 };
    const uses = textSlotUses(c);
    expect(uses.filter(([s]) => s === 0).map(([, w]) => w)).toEqual(['Top 2 press', 'Top 4 press', 'Macro 2 step 1']);
    expect(uses.filter(([s]) => s === 3)).toHaveLength(1);
  });
  it('ignores macro steps beyond the macro length', () => {
    const c = base(); c.macros[3].n = 0; c.macros[3].steps[0] = { type: ActionType.TypeText, param: 2 };
    expect(textSlotUses(c)).toEqual([]);
  });
});
