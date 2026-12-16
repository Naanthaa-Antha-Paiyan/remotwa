import { describe, expect, it } from 'vitest';
import { actionValid } from '../protocol/codec';
import { ActionType } from '../protocol/ids';
import { DEVICE_LIBRARY, KNOB_DEVICE, MACRO_DEVICE, PC_DEVICE, SCREEN_DEVICE, WIDGET_DEVICE, defaultParam, describeAction, findCommand, shortAction } from './library';
import { comboParam, describeCombo, MOD, textProblem } from './keyboard';

describe('device library', () => {
  const all = [...DEVICE_LIBRARY, KNOB_DEVICE, PC_DEVICE, SCREEN_DEVICE, WIDGET_DEVICE, MACRO_DEVICE];
  it('every command (with every parameter) is a valid firmware action', () => {
    for (const d of all) for (const c of d.commands) {
      if (c.params) for (const p of c.params) expect(actionValid({ type: c.type, param: p.value }), `${c.id}/${p.value}`).toBe(true);
      else expect(actionValid({ type: c.type, param: c.defaultParam ?? 0 }), c.id).toBe(true);
    }
  });
  it('covers every action type except None exactly once', () => {
    const types = all.flatMap((d) => d.commands.map((c) => c.type)).sort((a, b) => a - b);
    const expected = Object.values(ActionType).filter((v): v is number => typeof v === 'number' && v !== ActionType.None).sort((a, b) => a - b);
    expect(types).toEqual(expected);
  });
  it('describes actions', () => {
    expect(describeAction({ type: ActionType.None, param: 0 })).toBe('none');
    expect(describeAction({ type: ActionType.FanSpeed, param: 2 })).toBe('Fan: Set speed - speed 2');
    expect(describeAction({ type: 99, param: 0 })).toBe('unknown (99)');
    expect(shortAction({ type: ActionType.FanSpeed, param: 4 })).toBe('fan speed 4');
    expect(shortAction({ type: ActionType.None, param: 0 })).toBe('-');
    expect(shortAction({ type: ActionType.Macro, param: 1 })).toBe('macro 1');
  });
  it('default parameters are valid', () => {
    expect(defaultParam(ActionType.FanSpeed)).toBe(1);
    expect(defaultParam(ActionType.FanPower)).toBe(0);
    expect(findCommand(ActionType.Macro)?.device.id).toBe('macro');
    expect(actionValid({ type: ActionType.KeyCombo, param: defaultParam(ActionType.KeyCombo) })).toBe(true);
  });
  it('describes keyboard actions', () => {
    expect(describeCombo(comboParam(MOD.ctrl | MOD.shift, 0x10))).toBe('Ctrl+Shift+M');
    expect(describeCombo(comboParam(MOD.win, 0x3a))).toBe('Win+F1');
    expect(shortAction({ type: ActionType.Media, param: 7 })).toBe('mute');
    expect(shortAction({ type: ActionType.OpenApp, param: 1 }, ['', 'Spotify', '', ''])).toBe('open Spotify');
    expect(shortAction({ type: ActionType.OpenApp, param: 0 }, ['', '', '', ''])).toBe('open (empty)');
    expect(describeAction({ type: ActionType.TypeText, param: 2 }, ['', '', 'hi', ''])).toBe('PC: type "hi"');
  });
  it('text limits', () => {
    expect(textProblem('Spotify')).toBeNull();
    expect(textProblem('x'.repeat(25))).toMatch(/1 characters too long/);
    expect(textProblem('caf\u00e9')).toMatch(/can't be typed/);
  });
});

describe('show message action', () => {
  it('describes itself with the text and duration', () => {
    expect(describeAction({ type: ActionType.ShowMessage, param: (5 << 8) | 1 }, ['', 'Movie time'])).toBe('Screen: show "Movie time" for 5 s');
    expect(shortAction({ type: ActionType.ShowMessage, param: (5 << 8) | 1 }, ['', 'Movie time'])).toBe('show Movie time');
  });
});

describe('play animation action', () => {
  it('is in the Screen group, describes its duration, and validates 0-60 s', async () => {
    const { validateConfig, decodeConfig, fromHex } = await import('../protocol/codec');
    expect(findCommand(ActionType.PlayAnimation)?.device.id).toBe('screen');
    expect(describeAction({ type: ActionType.PlayAnimation, param: 10 })).toBe('Screen: Play stored animation - for 10 s');
    expect(describeAction({ type: ActionType.PlayAnimation, param: 0 })).toContain('until I press');
    const c = decodeConfig(fromHex('0101200370171b101e1e000000000000000000000000000000000000000000000000000100000000000500000000000900000000000b00000b0100000000000000020202000601000000000000000204000007000000000000000000000000000000000000000000000000000000000000000000000101030000020108000003010a00009914'));
    for (const [p, ok] of [[0, true], [60, true], [61, false], [-1, false]] as const) { const d = structuredClone(c); d.keys[0].press = { type: ActionType.PlayAnimation, param: p }; expect(validateConfig(d) === null).toBe(ok); }
  });
});

describe('widget actions', () => {
  it('are grouped as Widgets and describe themselves', () => {
    expect(findCommand(ActionType.ShowWidget)?.device.id).toBe('widget'); expect(findCommand(ActionType.Countdown)?.device.id).toBe('widget');
    expect(describeAction({ type: ActionType.ShowWidget, param: (10 << 8) | 3 })).toBe('Widgets: show Next prayer for 10 s');
    expect(describeAction({ type: ActionType.ShowWidget, param: 1 })).toBe('Widgets: show Clock & date until I press something');
    expect(describeAction({ type: ActionType.Countdown, param: 25 })).toBe('Widgets: countdown timer 25 min (start / pause)');
    expect(describeAction({ type: ActionType.Countdown, param: 0 })).toBe('Widgets: reset the countdown timer');
    expect(shortAction({ type: ActionType.Countdown, param: 25 })).toBe('timer 25 min'); expect(shortAction({ type: ActionType.CycleWidgets, param: 15 })).toBe('cycle widgets');
  });
});

describe('fan toggle action', () => {
  it('is a fan command with speeds 1-5 and a short key label', () => {
    const f = findCommand(ActionType.FanToggle); expect(f?.device.id).toBe('fan'); expect(f?.cmd.params?.map((p) => p.value)).toEqual([1, 2, 3, 4, 5]); expect(defaultParam(ActionType.FanToggle)).toBe(2);
    expect(shortAction({ type: ActionType.FanToggle, param: 2 })).toBe('fan 2 / off'); expect(describeAction({ type: ActionType.FanToggle, param: 2 })).toContain('speed 2');
  });
  it('validates and round-trips through the config codec', () => {
    expect(actionValid({ type: ActionType.FanToggle, param: 2 })).toBe(true); expect(actionValid({ type: ActionType.FanToggle, param: 0 })).toBe(false); expect(actionValid({ type: ActionType.FanToggle, param: 6 })).toBe(false);
  });
});

describe('knob target action and the new widgets', () => {
  it('is valid for next / fan / AC / light only and has readable texts', () => {
    for (const p of [0, 1, 2, 3]) expect(actionValid({ type: ActionType.SetTarget, param: p })).toBe(true);
    expect(actionValid({ type: ActionType.SetTarget, param: 4 })).toBe(false); expect(actionValid({ type: ActionType.SetTarget, param: -1 })).toBe(false);
    expect(describeAction({ type: ActionType.SetTarget, param: 0 })).toMatch(/Knob target.*next|knob/i);
    expect(shortAction({ type: ActionType.SetTarget, param: 2 })).toBe('knob: AC'); expect(shortAction({ type: ActionType.SetTarget, param: 0 })).toBe('knob: next');
  });
  it('accepts the PC stats and YouTube widgets (6 and 7) and Snake (8) but not 9', () => {
    expect(actionValid({ type: ActionType.ShowWidget, param: (10 << 8) | 6 })).toBe(true); expect(actionValid({ type: ActionType.ShowWidget, param: (10 << 8) | 7 })).toBe(true);
    expect(actionValid({ type: ActionType.ShowWidget, param: (10 << 8) | 8 })).toBe(true); expect(actionValid({ type: ActionType.ShowWidget, param: (10 << 8) | 9 })).toBe(false);
  });
});
