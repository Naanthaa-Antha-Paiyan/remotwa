// Mirrors firmware/desk_controller/ble_deck.h and config.h. Spec: docs/ble-protocol.md.
const BASE = '-7c3b-4e1f-9a2d-3b6f8c4e1a10';
export const SERVICE_UUID = '5d1a0001' + BASE;
export const CONFIG_UUID = '5d1a0002' + BASE;
export const COMMAND_UUID = '5d1a0003' + BASE;
export const EVENTS_UUID = '5d1a0004' + BASE;
export const STATE_UUID = '5d1a0005' + BASE;
export const DISPLAY_UUID = '5d1a0006' + BASE;
export const ANIM_UUID = '5d1a0007' + BASE;

export const NUM_KEYS = 9;
export const NUM_MACROS = 4;
export const MACRO_STEPS = 4;
export const CONFIG_BYTES_V1 = 134;
export const CONFIG_BYTES_V2 = 234;     // format 2: + 4 text slots
export const CONFIG_BYTES_V3 = 334;     // format 3: 8 text slots
export const CONFIG_BYTES_V4 = 336;     // format 4: + contrast, rotate
export const CONFIG_BYTES_V5 = 346;     // format 5: + knob override
export const CONFIG_BYTES = 361;        // format 6: + widgets, clock options, prayer times
export const NUM_TEXTS = 8;
export const FORMAT_VERSION = 6;
export const DEFAULT_CONTRAST = 207;

export enum ActionType {
  None = 0, FanPower, FanSpeed, FanBoost, FanOffIfOn, AcToggle, AcOn, AcOff, AcSwingPulse, LightPower, LightCt, Macro, KeyCombo, Media, OpenApp, TypeText, ShowMessage, PlayAnimation, ShowWidget, CycleWidgets, Countdown, FanToggle, TypeSecret, SetTarget,
}
export const ACTION_LABELS: Record<number, string> = {
  [ActionType.None]: 'none', [ActionType.FanPower]: 'fan power', [ActionType.FanSpeed]: 'fan speed',
  [ActionType.FanBoost]: 'fan boost', [ActionType.FanOffIfOn]: 'fan off if on', [ActionType.AcToggle]: 'AC on/off',
  [ActionType.AcOn]: 'AC on', [ActionType.AcOff]: 'AC off', [ActionType.AcSwingPulse]: 'AC swing pulse',
  [ActionType.LightPower]: 'light power', [ActionType.LightCt]: 'light colour temp', [ActionType.Macro]: 'macro',
  [ActionType.KeyCombo]: 'PC shortcut', [ActionType.Media]: 'media key', [ActionType.OpenApp]: 'open app', [ActionType.TypeText]: 'type text', [ActionType.ShowMessage]: 'show message', [ActionType.PlayAnimation]: 'play animation', [ActionType.ShowWidget]: 'show widget', [ActionType.CycleWidgets]: 'cycle widgets', [ActionType.Countdown]: 'countdown timer', [ActionType.FanToggle]: 'fan speed / off', [ActionType.SetTarget]: 'switch knob target', [ActionType.TypeSecret]: 'type password',
};
export enum KnobTurn { None = 0, FanSpeed, AcTemp, LightBrightness }
export const KNOB_TURN_LABELS: Record<number, string> = {
  [KnobTurn.None]: 'none', [KnobTurn.FanSpeed]: 'fan speed', [KnobTurn.AcTemp]: 'AC temperature', [KnobTurn.LightBrightness]: 'light brightness',
};
export const KEY_NAMES = ['Top 1', 'Top 2', 'Top 3', 'Top 4', 'Bottom 1', 'Bottom 2', 'Bottom 3', 'Bottom 4', 'Hero key'];
export const KNOB_CONTEXT_NAMES = ['Fan', 'AC', 'Light'];

export enum Command { Save = 1, ResetDefaults = 2, Reload = 3, Version = 4, DisplaySave = 5, DisplayReset = 6, DisplayReload = 7, Capture = 8, AnimSettings = 9, AnimBegin = 10, AnimEnd = 11, AnimDelete = 12, SetTime = 13, PreviewWidget = 14, SetName = 15, FwBegin = 16, FwEnd = 17, FwAbort = 18 }
export enum EventType {
  KeyDown = 1, KeyUp = 2, KeyHold = 3, Knob = 4, KnobPush = 5, IrSent = 6, ConfigResult = 0x10, CommandAck = 0x11, Version = 0x12, DisplayResult = 0x13, Capture = 0x14,
}
export const RESULT_LABELS: Record<number, string> = {
  0: 'ok', 1: 'CRC error', 2: 'chunk sequence error', 3: 'too long', 4: 'invalid value', 5: 'unknown format version', 6: 'wrong length',
};

/** Knob mode: how the knob decides what it controls (Config.knobMode). */
export const KNOB_MODE_LABELS = ['Follows the last key I pressed', 'Always the fan', 'Always the AC', 'Always the light', 'Always my own actions'];

/** Widgets a key can show (ids match the firmware). */
export const WIDGETS: Array<{ id: number; name: string; hint: string }> = [
  { id: 1, name: 'Clock & date', hint: 'Needs the clock set (the app does it when it connects)' },
  { id: 2, name: 'Countdown timer', hint: 'While it shows: turn the knob to set the minutes, push the knob to start, pause or resume' },
  { id: 3, name: 'Next prayer', hint: 'Uses the prayer times you set below' },
  { id: 4, name: 'Connection', hint: 'Uptime, and how long the deck has been linked' },
  { id: 5, name: 'System info', hint: 'Memory, firmware version and build date' },
  { id: 6, name: 'PC stats', hint: 'CPU, memory and disk of this PC. Needs the remotwa Windows app running' },
  { id: 7, name: 'YouTube', hint: 'Subscribers and the last video. Set the channel under Display > Widgets (Windows app)' },
  { id: 8, name: 'Snake game', hint: 'A game. Top 3 = up, Bottom 2 = left, Bottom 3 = down, Bottom 4 = right. Any of them starts the game. Hero key closes it, knob push starts a new game' },
];
export const widgetName = (id: number) => WIDGETS.find((w) => w.id === id)?.name ?? 'none';
export const PRAYER_NAMES = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
export const PRAYER_OFF = 0xffff;
