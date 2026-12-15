// "Type password": same storage as "Type text" on the board, but the web app never shows, logs, diffs or exports it.
import { describe, expect, it } from 'vitest';
import { decodeConfig, encodeConfig, fromHex, validateConfig, type Config } from '../protocol/codec';
import { ActionType } from '../protocol/ids';
import { diffConfigs } from '../config/diff';
import { exportConfigJson, importConfigJson } from '../config/json';
import { describeAction, findCommand, shortAction } from './library';
import { isTextAction, secretSlots, textsWithoutSecrets } from './textSlots';

const GOLDEN = '0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914';
const base = (): Config => decodeConfig(fromHex(GOLDEN));
const withPassword = (): Config => { const c = base(); c.keys[2].press = { type: ActionType.TypeSecret, param: 3 }; c.texts[3] = 'hunter2!'; c.texts[1] = 'notepad'; return c; };

describe('type password action', () => {
  it('is a text action in the PC library, marked secret', () => {
    expect(isTextAction(ActionType.TypeSecret)).toBe(true);
    const f = findCommand(ActionType.TypeSecret);
    expect(f?.device.id).toBe('pc'); expect(f?.cmd.secret).toBe(true);
  });
  it('is accepted by the codec and survives a round trip (slot 0..7 only)', () => {
    const c = withPassword();
    expect(decodeConfig(encodeConfig(c)).keys[2].press).toEqual({ type: ActionType.TypeSecret, param: 3 });
    expect(decodeConfig(encodeConfig(c)).texts[3]).toBe('hunter2!');
    const bad = withPassword(); bad.keys[2].press = { type: ActionType.TypeSecret, param: 8 };
    expect(validateConfig(c)).toBeNull(); expect(validateConfig(bad)).not.toBeNull();
  });
  it('never puts the password in a description or key label', () => {
    const c = withPassword();
    expect(describeAction(c.keys[2].press, c.texts)).not.toContain('hunter2');
    expect(shortAction(c.keys[2].press, c.texts)).not.toContain('hunter2');
    expect(shortAction(c.keys[2].press, c.texts)).toBe('type password');
  });
  it('finds the password slots, including in macros and the knob', () => {
    const c = withPassword();
    c.macros[0].n = 1; c.macros[0].steps[0] = { type: ActionType.TypeSecret, param: 5 };
    c.knobPush = { type: ActionType.TypeSecret, param: 6 };
    expect([...secretSlots(c)].sort()).toEqual([3, 5, 6]);
  });
  it('hides the password in the change list but shows ordinary text', () => {
    const a = withPassword(), b = withPassword(); b.texts[3] = 'another-one'; b.texts[1] = 'wordpad';
    const d = diffConfigs(a, b);
    expect(d.join('\n')).not.toContain('hunter2'); expect(d.join('\n')).not.toContain('another-one');
    expect(d).toContain('Text 4: password changed'); expect(d).toContain('Text 2: "notepad" -> "wordpad"');
  });
  it('leaves passwords out of exported files, keeps ordinary text', () => {
    const json = exportConfigJson(withPassword());
    expect(json).not.toContain('hunter2'); expect(json).toContain('notepad');
    const back = importConfigJson(json);
    expect(back.texts[3]).toBe(''); expect(back.keys[2].press.type).toBe(ActionType.TypeSecret);
    expect(textsWithoutSecrets(withPassword())[3]).toBe('');
  });
});
